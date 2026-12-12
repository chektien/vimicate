import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import v8 from 'node:v8';
import vm from 'node:vm';
import {
  MAX_ITEM_CHARS, MIN_CONTEXT_CHARS, QUESTION_TOOLS, createQuestionContextGuard, registerQuestionContextOrder,
} from './question-context-order.mjs';

const SESSION = 'agent:main:direct:example';
const CONTEXT = 'The 12.7 plugin build 3629 is staged but not selected. It passed the compatibility check on both clones, '
  + 'and the live Gateway still runs the previous build. Selecting it needs one restart.';
const tick = () => Promise.resolve();
// About 4,300 characters of one repeated line, more than one item keeps. A repeated sentence counts once (23).
const REPEATED_LINES = 'Checking the build log.\n'.repeat(180);
const REPEATED_CHARS = 'Checking the build log.'.length;
const FINDING_72 = 'The staged build passed both clone checks and still waits for selection.';
// Every guard records what it reports, so a test can tell an allow earned by context from the once-only release.
const fast = (options = {}) => {
  const log = [];
  const guard = createQuestionContextGuard({ graceMs: 0, sleep: tick, onRefusal: info => log.push(info), ...options });
  return Object.assign(guard, { log });
};
const allowedByContext = guard => guard.log.every(entry => !entry.allowed);
const start = (runId, sessionKey = SESSION) => ({ runId, sessionKey, stream: 'lifecycle', data: { phase: 'start', startedAt: 1 } });
const end = runId => ({ runId, sessionKey: SESSION, stream: 'lifecycle', data: { phase: 'end' } });
// claude-cli shapes (`execute.runtime` emitCliAssistantDelta, emitCliCommentaryText, emitCliCompletedReply).
const cliDelta = (runId, text) => ({ runId, stream: 'assistant', data: { itemId: `cli-${runId}`, text, delta: text } });
const cliCommentary = (runId, n, text) => ({ runId, stream: 'item',
  data: { kind: 'preamble', itemId: `commentary-${runId}-${n}`, phase: 'end', title: 'commentary', status: 'running', progressText: text } });
const cliCompleted = (runId, index, text) => ({ runId, stream: 'assistant', data: { assistantMessageIndex: index, completedText: text } });
// Codex shapes (`CodexAssistantProjection` assistant deltas and commentary progress).
const codexDelta = (runId, itemId, text, delta) => ({ runId, sessionKey: SESSION, stream: 'assistant', data: { itemId, occurrenceId: `${itemId}:0`, text, delta } });
const codexCommentary = (runId, itemId, phase, text) => ({ runId, sessionKey: SESSION, stream: 'item',
  data: { itemId, kind: 'preamble', title: 'Preamble', phase, progressText: text, source: 'codex-app-server' } });
const ask = (runId, sessionKey = SESSION) => [{ toolName: 'ask_user', params: { questions: [] }, runId },
  { toolName: 'ask_user', runId, sessionKey, agentId: 'main' }];

test('the question-first turn is refused with a corrective reason the model can act on', async () => {
  const guard = fast();
  guard.observe(start('r1'));
  const result = await guard.check(...ask('r1'));
  assert.equal(result.block, true);
  assert.match(result.blockReason, /^ask_user was not run\./u);
  assert.match(result.blockReason, /Write that context first as visible text/u);
  assert.match(result.blockReason, new RegExp(`It needs at least ${MIN_CONTEXT_CHARS} characters\\. `, 'u'));
  assert.match(result.blockReason, /call ask_user again with the same question/u);
  // The retry it asks for always runs, so it never asks for a step the runtime may be unable to take.
  assert.match(result.blockReason, /refuses only once per turn, so that call runs even if this runtime cannot show text before a tool call/u);
  assert.match(result.blockReason, /Nothing was shown to the user\.$/u);
});

test('visible text below the floor is refused, and the floor counts any visible text, whatever it says', async () => {
  // Exactly one character short, then exactly the floor, in one sentence.
  const sentence = chars => `${'Checking the build log for the staging clone '.repeat(3).slice(0, chars - 1)}.`;
  assert.equal(sentence(MIN_CONTEXT_CHARS - 1).length, MIN_CONTEXT_CHARS - 1);
  const short = fast();
  short.observe(start('r1'));
  short.observe(cliDelta('r1', sentence(MIN_CONTEXT_CHARS - 1)));
  assert.equal((await short.check(...ask('r1')))?.block, true);
  assert.deepEqual(short.log, [{ chars: MIN_CONTEXT_CHARS - 1, minChars: MIN_CONTEXT_CHARS }]);
  const enough = fast();
  enough.observe(start('r1'));
  enough.observe(cliDelta('r1', sentence(MIN_CONTEXT_CHARS)));
  assert.equal(await enough.check(...ask('r1')), undefined);
  assert.deepEqual(enough.log, []);
  // Progress lines and a question announcement count like any other text once they reach the floor.
  const progress = fast();
  progress.observe(start('r1'));
  progress.observe(cliCommentary('r1', 1, 'Checking the build logs.'));
  progress.observe(cliCommentary('r1', 2, "Now I'll run the compatibility check on both clones."));
  progress.observe(cliCommentary('r1', 3, 'Still working. Waiting for the tests to finish.'));
  progress.observe(cliDelta('r1', 'Done. I have one question for you.'));
  assert.equal(await progress.check(...ask('r1')), undefined);
  assert.deepEqual(progress.log, []);
});

test('context written before the card in the same turn allows it, for claude-cli and Codex shapes', async () => {
  const cli = fast();
  cli.observe(start('r1'));
  cli.observe(cliCommentary('r1', 1, 'Checking the build logs.'));
  cli.observe(cliDelta('r1', CONTEXT));
  assert.equal(await cli.check(...ask('r1')), undefined);

  const codex = fast();
  codex.observe(start('c1'));
  // Codex streams a commentary item provisionally, clears it and then reports it as a preamble.
  codex.observe(codexDelta('c1', 'msg-1', CONTEXT.slice(0, 40), CONTEXT.slice(0, 40)));
  codex.observe(codexDelta('c1', 'msg-1', '', ''));
  codex.observe(codexCommentary('c1', 'msg-1', 'update', CONTEXT.slice(0, 90)));
  codex.observe(codexCommentary('c1', 'msg-1', 'end', CONTEXT));
  assert.equal(await codex.check(...ask('c1')), undefined);

  const completed = fast();
  completed.observe(start('r2'));
  completed.observe(cliCompleted('r2', 0, `Checking X.\n\n${CONTEXT}`));
  assert.equal(await completed.check(...ask('r2')), undefined);
});

test('context earlier in the turn still counts after tool calls and progress, and for a second card', async () => {
  const guard = fast();
  guard.observe(start('r1'));
  guard.observe(cliDelta('r1', CONTEXT));
  guard.observe({ runId: 'r1', stream: 'tool', data: { phase: 'start', name: 'exec' } });
  guard.observe(cliCommentary('r1', 1, 'Running the tests.'));
  assert.equal(await guard.check(...ask('r1')), undefined);
  // A re-ask after a timeout in the same turn is allowed by the same context.
  assert.equal(await guard.check(...ask('r1')), undefined);
});

test('context shown only in an earlier turn does not count for the new turn', async () => {
  const guard = fast();
  guard.observe(start('wake-1'));
  guard.observe(cliDelta('wake-1', CONTEXT));
  guard.observe(end('wake-1'));
  guard.observe(start('wake-2'));
  assert.equal((await guard.check(...ask('wake-2')))?.block, true);
});

test('a sentence repeated across the commentary and the reply text is counted once', async () => {
  const guard = fast();
  const sentence = 'The staged build passed both clone checks and still waits for selection.';
  assert.ok(sentence.length < MIN_CONTEXT_CHARS && sentence.length * 2 >= MIN_CONTEXT_CHARS);
  guard.observe(start('r1'));
  guard.observe(cliCommentary('r1', 1, sentence));
  guard.observe(cliDelta('r1', sentence));
  assert.equal((await guard.check(...ask('r1')))?.block, true);
});

test('text that arrives just after the tool call, inside the grace window, allows the card', async () => {
  const guard = createQuestionContextGuard({ graceMs: 300, pollMs: 10 });
  guard.observe(start('r1'));
  const pending = guard.check(...ask('r1'));
  setTimeout(() => guard.observe(cliDelta('r1', CONTEXT)), 30);
  assert.equal(await pending, undefined);
});

test('the run is found by session when the tool context carries another run id', async () => {
  const guard = fast();
  guard.observe(start('gateway-run'));
  assert.equal((await guard.check({ toolName: 'ask_user', params: {} }, { toolName: 'ask_user', runId: 'loopback-run', sessionKey: SESSION }))?.block, true);
  guard.observe(cliDelta('gateway-run', CONTEXT));
  assert.equal(await guard.check({ toolName: 'ask_user', params: {} }, { toolName: 'ask_user', runId: 'loopback-run', sessionKey: SESSION }), undefined);
  assert.ok(allowedByContext(guard));
});

test('it fails open whenever it cannot read the whole turn', async () => {
  const guard = fast();
  // No run seen at all, for example after a plugin reload in the middle of a run.
  assert.equal(await guard.check(...ask('unknown')), undefined);
  // Text seen without the start of its run: earlier text may be missing.
  guard.observe(cliDelta('late', 'Checking.'));
  assert.equal(await guard.check(...ask('late')), undefined);
  // The run ended, so its record is gone.
  guard.observe(start('r1'));
  guard.observe(end('r1'));
  assert.equal(await guard.check(...ask('r1')), undefined);
  // A record for a different session.
  guard.observe(start('r2', 'agent:main:direct:other'));
  assert.equal(await guard.check(...ask('r2', SESSION)), undefined);
  // A context that throws while being read.
  guard.observe(start('r3'));
  const hostile = new Proxy({}, { get() { throw new Error('unreadable'); } });
  assert.equal(await guard.check({ toolName: 'ask_user' }, hostile), undefined);
  // Malformed events are ignored without throwing.
  for (const event of [undefined, null, 1, { stream: 'assistant' }, { runId: 'r3', stream: 'assistant', data: null },
    { runId: 'r3', stream: 'item', data: { kind: 'preamble', progressText: 3 } }]) guard.observe(event);
  assert.equal((await guard.check(...ask('r3')))?.block, true);
});

test('only ask_user is checked, so review-card exec commands and other tools pass untouched', async () => {
  assert.deepEqual(QUESTION_TOOLS, ['ask_user']);
  const guard = fast();
  guard.observe(start('r1'));
  for (const toolName of ['exec', 'message', 'sessions_send', 'request_user_input_async']) {
    const params = toolName === 'exec' ? { command: 'python3 -I scripts/review-card.py ask --context-file c.txt' } : {};
    assert.equal(await guard.check({ toolName, params }, { toolName, runId: 'r1', sessionKey: SESSION }), undefined, toolName);
  }
});

test('sentences are compared exactly after collapsing whitespace, and markers are visible text', async () => {
  const guard = fast();
  guard.observe(start('r1'));
  guard.observe(cliCommentary('r1', 1, '- Checking X.\n  The staged   build passed.'));
  guard.observe(cliDelta('r1', '## Summary\nThe staged build\tpassed.\n\n  '));
  assert.equal((await guard.check(...ask('r1')))?.block, true);
  // Three distinct sentences joined by single spaces. The whitespace variants of one sentence count once.
  assert.deepEqual(guard.log, [{ chars: ['- Checking X.', 'The staged build passed.', '## Summary'].join(' ').length, minChars: MIN_CONTEXT_CHARS }]);
});

// Sol round 6.
test('sentences that differ only in case, a sign or a marker are never merged', async () => {
  const finding = dir => `The migrated queue database now lives at /srv/qa/${dir}/state.sqlite on the clone.`;
  const latency = sign => `${sign}12 ms is the median latency change after the patch on the clone.`;
  const pairs = { case: [finding('Release'), finding('release')], sign: [latency('-'), latency('')],
    marker: [`- ${FINDING_72}`, FINDING_72] };
  for (const [name, [first, second]] of Object.entries(pairs)) {
    // Either one alone is below the floor, both together reach it.
    assert.ok(first.length < MIN_CONTEXT_CHARS && second.length < MIN_CONTEXT_CHARS, name);
    assert.ok(first.length + second.length + 1 >= MIN_CONTEXT_CHARS, name);
    for (const shape of ['commentary', 'reply', 'one line']) {
      const guard = fast();
      guard.observe(start('r1'));
      if (shape === 'commentary') {
        guard.observe(cliCommentary('r1', 1, first));
        guard.observe(cliCommentary('r1', 2, second));
      } else if (shape === 'reply') {
        guard.observe(cliCommentary('r1', 1, first));
        guard.observe(cliDelta('r1', second));
      } else {
        guard.observe(cliDelta('r1', `${first}\n${second}`));
      }
      assert.equal(await guard.check(...ask('r1')), undefined, `${name} ${shape}`);
      assert.deepEqual(guard.log, [], `${name} ${shape}`);
    }
  }
  // A sentence over 200 characters is keyed by a hash of all its text, so two that share their first 200
  // characters stay distinct. Any such sentence clears the default floor alone, so a higher floor shows it.
  const head = `The build failed on ${'module '.repeat(40)}`;
  const guard = fast({ minChars: 600 });
  guard.observe(start('r1'));
  guard.observe(cliCommentary('r1', 1, `${head}alpha.\n${REPEATED_LINES}`));
  guard.observe(cliCommentary('r1', 2, `${head}omega.\n${REPEATED_LINES}`));
  assert.ok(guard.storedChars() <= 2 * MAX_ITEM_CHARS);
  assert.equal(await guard.check(...ask('r1')), undefined);
  assert.deepEqual(guard.log, []);
  assert.ok(head.length + 6 + REPEATED_CHARS + 1 < 600 && 2 * (head.length + 6) + REPEATED_CHARS + 2 >= 600);
});

test('the space between sentences counts, so exactly 120 visible characters across two sentences reach the floor', async () => {
  const first = 'The staged build passed both clone checks on this machine.';
  const rest = 'The live Gateway still runs the previous build and needs one restart to select it today.';
  const second = total => `${rest.slice(0, total - first.length - 2)}.`;
  assert.equal(`${first} ${second(MIN_CONTEXT_CHARS)}`.length, MIN_CONTEXT_CHARS);
  const shapes = {
    'one sentence pair': (guard, total) => guard.observe(cliDelta('r1', `${first} ${second(total)}`)),
    'two lines': (guard, total) => guard.observe(cliDelta('r1', `${first}\n${second(total)}`)),
    'two items': (guard, total) => {
      guard.observe(cliCommentary('r1', 1, first));
      guard.observe(cliDelta('r1', second(total)));
    },
  };
  for (const [name, shape] of Object.entries(shapes)) {
    const enough = fast();
    enough.observe(start('r1'));
    shape(enough, MIN_CONTEXT_CHARS);
    assert.equal(await enough.check(...ask('r1')), undefined, name);
    assert.deepEqual(enough.log, [], name);
    const short = fast();
    short.observe(start('r1'));
    shape(short, MIN_CONTEXT_CHARS - 1);
    assert.equal((await short.check(...ask('r1')))?.block, true, name);
    assert.deepEqual(short.log, [{ chars: MIN_CONTEXT_CHARS - 1, minChars: MIN_CONTEXT_CHARS }], name);
  }
});

test('an event the observer cannot read leaves its run unenforced, so its card is allowed', async () => {
  const throwing = { toString() { throw new Error('no string'); } };
  const unreadable = {
    'assistant itemId without a string form': { runId: 'r1', stream: 'assistant', data: { itemId: Object.create(null), text: CONTEXT, delta: CONTEXT } },
    'assistant itemId symbol': { runId: 'r1', stream: 'assistant', data: { itemId: Symbol('item'), delta: CONTEXT } },
    'commentary itemId that throws': { runId: 'r1', stream: 'item', data: { kind: 'preamble', itemId: throwing, progressText: CONTEXT } },
    'completed index without a string form': { runId: 'r1', stream: 'assistant', data: { assistantMessageIndex: Object.create(null), completedText: CONTEXT } },
    'data getter that throws': { runId: 'r1', stream: 'assistant', data: { get text() { throw new Error('unreadable'); } } },
  };
  for (const [name, event] of Object.entries(unreadable)) {
    for (const order of ['after start', 'before start']) {
      const guard = fast();
      if (order === 'after start') guard.observe(start('r1'));
      assert.doesNotThrow(() => guard.observe(event), name);
      if (order === 'before start') guard.observe(start('r1'));
      assert.equal(await guard.check(...ask('r1')), undefined, `${name} ${order}`);
      assert.deepEqual(guard.log, [], `${name} ${order}`);
      // Other runs are still enforced.
      guard.observe(start('r2', 'agent:main:direct:other'));
      assert.equal((await guard.check(...ask('r2', 'agent:main:direct:other')))?.block, true, `${name} ${order}`);
    }
  }
});

// Sol round 7.
test('the observer reads the run id once, so an unreadable event marks the run it was read for', async () => {
  for (const second of ['throws', 'another run']) {
    let reads = 0;
    const event = {
      get runId() {
        reads += 1;
        if (reads === 1) return 'r1';
        if (second === 'throws') throw new Error('read once');
        return 'r2';
      },
      stream: 'assistant',
      data: { itemId: Object.create(null), text: CONTEXT, delta: CONTEXT },
    };
    const guard = fast();
    guard.observe(start('r1'));
    guard.observe(start('r2', 'agent:main:direct:other'));
    assert.doesNotThrow(() => guard.observe(event), second);
    assert.equal(reads, 1, second);
    assert.equal(await guard.check(...ask('r1')), undefined, second);
    assert.deepEqual(guard.log, [], second);
    // The run a second read would have named is still enforced.
    assert.equal((await guard.check(...ask('r2', 'agent:main:direct:other')))?.block, true, second);
  }
});

// Sol round 7.
test('a visible line that reads like a length and digest never shares a key with the long sentence it names', async () => {
  const long = `The staged build passed ${'every clone check '.repeat(11)}on this machine and waits for one restart.`;
  assert.ok(long.length > 200 && !/[.!?…]\s/u.test(long));
  const digest = `${long.length}:${createHash('sha256').update(long, 'utf16le').digest('base64')}`;
  const both = long.length + 1 + digest.length;
  const shapes = {
    'digest line first': guard => guard.observe(cliDelta('r1', `${digest}\n${long}`)),
    'long sentence first': guard => guard.observe(cliDelta('r1', `${long}\n${digest}`)),
    'two items': guard => {
      guard.observe(cliCommentary('r1', 1, digest));
      guard.observe(cliDelta('r1', long));
    },
  };
  for (const [name, shape] of Object.entries(shapes)) {
    // At the default floor the long sentence alone allows the card.
    const plain = fast();
    plain.observe(start('r1'));
    shape(plain);
    assert.equal(await plain.check(...ask('r1')), undefined, name);
    assert.deepEqual(plain.log, [], name);
    // Both are counted, exactly, so a floor of both together is reached and one more is not.
    const exact = fast({ minChars: both });
    exact.observe(start('r1'));
    shape(exact);
    assert.equal(await exact.check(...ask('r1')), undefined, name);
    assert.deepEqual(exact.log, [], name);
    const over = fast({ minChars: both + 1 });
    over.observe(start('r1'));
    shape(over);
    assert.equal((await over.check(...ask('r1')))?.block, true, name);
    assert.deepEqual(over.log, [{ chars: both, minChars: both + 1 }], name);
  }
});

// Sol round 7.
test('a large reply is released once its run ends, with no regular expression match state holding it', () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  const guard = fast();
  const size = 8_000_000;
  const feed = () => {
    guard.observe(start('big'));
    guard.observe(cliCompleted('big', 0, `${'x'.repeat(size)}. ${'y'.repeat(size)}\n${CONTEXT}\n`));
    guard.observe(end('big'));
  };
  gc();
  const before = process.memoryUsage().heapUsed;
  feed();
  gc();
  const retained = process.memoryUsage().heapUsed - before;
  // Nothing else may run a regular expression before these reads.
  const lastSubject = RegExp.input.length;
  assert.equal(guard.size(), 0);
  assert.equal(guard.storedChars(), 0);
  assert.equal(lastSubject, 0);
  // The whole 16 MB reply would remain if the last match still held it.
  assert.ok(retained < size / 2, `retained ${retained} bytes`);
});

test('a retained tail or key is a copy, so a discarded large snapshot is not kept alive', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  const guard = fast();
  const snapshots = 16, size = 2_000_000;
  // Each run sees one 2 MB completed reply whose head is dropped. Only its last sentences are kept.
  const feed = index => {
    const runId = `heap-${index}`;
    guard.observe(start(runId, `agent:main:direct:heap${index}`));
    guard.observe(cliCompleted(runId, 0, `${index} ${'x'.repeat(size)}. ${'y'.repeat(size)}\n${CONTEXT}\n`));
  };
  gc();
  const before = process.memoryUsage().heapUsed;
  for (let index = 0; index < snapshots; index += 1) feed(index);
  gc();
  const retained = process.memoryUsage().heapUsed - before;
  assert.ok(guard.storedChars() <= snapshots * MAX_ITEM_CHARS);
  assert.ok(retained < (snapshots * size) / 4, `retained ${retained} bytes`);
  assert.equal(await guard.check(...ask(`heap-${snapshots - 1}`, `agent:main:direct:heap${snapshots - 1}`)), undefined);
  // The copy keeps every UTF-16 code unit, including a lone surrogate.
  const exact = fast({ minChars: 10_000 });
  exact.observe(start('r1'));
  exact.observe(cliDelta('r1', `${'z'.repeat(MAX_ITEM_CHARS)}\nA lone \uD800 surrogate and 😀 stay as written.`));
  assert.equal((await exact.check(...ask('r1')))?.block, true);
  assert.deepEqual(exact.log, [{ chars: MAX_ITEM_CHARS + 1 + 'A lone \uD800 surrogate and 😀 stay as written.'.length, minChars: 10_000 }]);
});

test('registration subscribes to agent events and registers before_tool_call for ask_user only', async () => {
  const listeners = [], hooks = [], services = [], warnings = [], infos = [];
  const api = {
    runtime: { events: { onAgentEvent(listener) { listeners.push(listener); return () => listeners.splice(listeners.indexOf(listener), 1); } } },
    on(name, handler, options) { hooks.push({ name, handler, options }); },
    registerService(service) { services.push(service); },
    logger: { warn: message => warnings.push(message), info: message => infos.push(message) },
  };
  const registered = registerQuestionContextOrder(api, { graceMs: 0, sleep: tick });
  assert.equal(registered.active, true);
  assert.equal(listeners.length, 1);
  assert.deepEqual(hooks.map(({ name, options }) => [name, options]), [['before_tool_call', { matcher: ['ask_user'] }]]);
  listeners[0](start('r1'));
  const refused = await hooks[0].handler(...ask('r1'));
  assert.equal(refused.block, true);
  // The log line holds counts only, never transcript text.
  assert.deepEqual(infos, [`vimicate question context order: refused ask_user before visible context (0 of ${MIN_CONTEXT_CHARS} characters)`]);
  listeners[0](cliDelta('r1', CONTEXT));
  assert.equal(await hooks[0].handler(...ask('r1')), undefined);
  services[0].stop();
  assert.equal(listeners.length, 0);
  services[0].start();
  assert.equal(listeners.length, 1);
  assert.deepEqual(warnings, []);
});

test('registration stays inactive without the event stream or the hook API, and never throws', () => {
  const hooks = [];
  assert.deepEqual(registerQuestionContextOrder({ on: name => hooks.push(name), runtime: {} }), { active: false });
  assert.deepEqual(registerQuestionContextOrder({ runtime: { events: { onAgentEvent: () => () => {} } } }), { active: false });
  assert.deepEqual(hooks, []);
  let unsubscribed = false;
  const warnings = [];
  const throwingOn = { runtime: { events: { onAgentEvent: () => () => { unsubscribed = true; } } },
    on() { throw new Error('typed hook refused'); }, logger: { warn: message => warnings.push(message) } };
  assert.deepEqual(registerQuestionContextOrder(throwingOn), { active: false });
  assert.equal(unsubscribed, true);
  assert.deepEqual(warnings, ['vimicate question context order unavailable: typed hook refused']);
  assert.deepEqual(registerQuestionContextOrder(new Proxy({}, { get() { throw new Error('hostile api'); } })), { active: false });
  assert.deepEqual(registerQuestionContextOrder(undefined), { active: false });
});

test('memory stays bounded across many runs and items', () => {
  const guard = fast();
  for (let index = 0; index < 600; index += 1) guard.observe(start(`run-${index}`, `agent:main:direct:s${index}`));
  assert.ok(guard.size() <= 512);
  guard.observe(start('big'));
  for (let index = 0; index < 200; index += 1) guard.observe(cliCommentary('big', index, `Line ${index} ${'x'.repeat(5000)}`));
  assert.ok(guard.size() <= 512);
  for (let index = 0; index < 20; index += 1) guard.observe({ runId: 'big', stream: 'assistant', data: { itemId: 'one', delta: 'y'.repeat(3000) } });
  assert.ok(guard.storedChars() <= 64 * MAX_ITEM_CHARS);
  // Retired sentences are kept as short keys, and each set stops once it alone reaches the floor.
  const findings = fast();
  findings.observe(start('f1'));
  for (let index = 0; index < 2000; index += 1) {
    findings.observe({ runId: 'f1', stream: 'assistant', data: { itemId: `item-${index % 70}`, delta: `Build ${index} failed because rule ${index} changed. ` } });
  }
  findings.observe(cliDelta('f1', `${'z'.repeat(9000)} ${REPEATED_LINES}`));
  assert.ok(findings.storedKeyChars() <= 65 * (MIN_CONTEXT_CHARS + 220), String(findings.storedKeyChars()));
});

test('a long claude-cli turn in one item still counts context written after 4,000 characters of a repeated line', async () => {
  assert.ok(REPEATED_LINES.length > MAX_ITEM_CHARS);
  const guard = fast();
  guard.observe(start('r1'));
  // claude-cli streams the whole turn under one item id, resending the full text with each delta.
  let text = '';
  for (const line of REPEATED_LINES.split(/(?<=\n)/u)) guard.observe(cliDelta('r1', (text += line)));
  assert.equal((await guard.check(...ask('r1')))?.block, true);
  // Obeying the refusal appends the context past the item's first 4,000 characters, and it now counts.
  guard.observe(cliDelta('r1', (text += CONTEXT)));
  assert.equal(await guard.check(...ask('r1')), undefined);
  assert.ok(allowedByContext(guard));
  assert.ok(guard.storedChars() <= MAX_ITEM_CHARS);

  // The same through delta-only events.
  const deltas = fast();
  deltas.observe(start('c1'));
  for (const line of REPEATED_LINES.split(/(?<=\n)/u)) deltas.observe({ runId: 'c1', stream: 'assistant', data: { itemId: 'msg', delta: line } });
  assert.equal((await deltas.check(...ask('c1')))?.block, true);
  deltas.observe({ runId: 'c1', stream: 'assistant', data: { itemId: 'msg', delta: CONTEXT } });
  assert.equal(await deltas.check(...ask('c1')), undefined);
  assert.ok(allowedByContext(deltas));
  assert.ok(deltas.storedChars() <= MAX_ITEM_CHARS);
});

test('context at the head of a long item still counts after its text is dropped, until the item is cleared', async () => {
  const guard = fast();
  guard.observe(start('r1'));
  const text = `${CONTEXT}\n${REPEATED_LINES}${REPEATED_LINES}`;
  guard.observe(cliDelta('r1', text.slice(0, 5000)));
  guard.observe(cliDelta('r1', text));
  assert.ok(guard.storedChars() <= MAX_ITEM_CHARS);
  assert.equal(await guard.check(...ask('r1')), undefined);
  // A replacement that does not extend the item, such as a cleared provisional stream, drops its count.
  guard.observe(cliDelta('r1', ''));
  assert.equal((await guard.check(...ask('r1')))?.block, true);
});

test('a cancel during the late-text wait lets the cancel win, with no refusal logged', async () => {
  const refusals = [];
  const guard = createQuestionContextGuard({ graceMs: 300, pollMs: 10, onRefusal: info => refusals.push(info) });
  guard.observe(start('r1'));
  const controller = new AbortController();
  const [event, ctx] = ask('r1');
  const pending = guard.check(event, { ...ctx, abortSignal: controller.signal });
  setTimeout(() => controller.abort(), 30);
  assert.equal(await pending, undefined);
  // Already cancelled before the check.
  assert.equal(await guard.check(event, { ...ctx, abortSignal: AbortSignal.abort() }), undefined);
  assert.deepEqual(refusals, []);
  // Without a cancel the same turn is refused and logged.
  assert.equal((await guard.check(event, { ...ctx, abortSignal: new AbortController().signal }))?.block, true);
  assert.equal(refusals.length, 1);
});

test('a service stop drops every run, so a run in flight across it fails open instead of refusing', async () => {
  const listeners = [], hooks = [], services = [];
  const api = {
    runtime: { events: { onAgentEvent(listener) { listeners.push(listener); return () => listeners.splice(listeners.indexOf(listener), 1); } } },
    on(name, handler, options) { hooks.push({ name, handler, options }); },
    registerService(service) { services.push(service); },
  };
  const { guard } = registerQuestionContextOrder(api, { graceMs: 0, sleep: tick });
  listeners[0](start('r1'));
  assert.equal((await hooks[0].handler(...ask('r1')))?.block, true);
  services[0].stop();
  assert.equal(guard.size(), 0);
  services[0].start();
  assert.equal(await hooks[0].handler(...ask('r1')), undefined);
});

// Sol round 2. About 4,200 characters of one progress sentence in a single paragraph with no line break.
const PROGRESS_PARAGRAPH = 'Checking the build log. '.repeat(175);
const chunks = (text, size) => Array.from({ length: Math.ceil(text.length / size) }, (_, index) => text.slice(index * size, (index + 1) * size));

test('a long repeated paragraph is counted once after its head is dropped, however it streams', async () => {
  const paragraphs = { paragraph: PROGRESS_PARAGRAPH };
  // One whole-text event, cumulative text in chunks that end mid-sentence, and deltas in the same chunks.
  const streams = {
    whole: (guard, paragraph) => guard.observe(cliDelta('r1', paragraph)),
    cumulative: (guard, paragraph) => {
      let text = '';
      for (const chunk of chunks(paragraph, 37)) guard.observe(cliDelta('r1', (text += chunk)));
    },
    deltas: (guard, paragraph) => {
      for (const chunk of chunks(paragraph, 37)) guard.observe({ runId: 'r1', stream: 'assistant', data: { itemId: 'msg', delta: chunk } });
    },
  };
  for (const [kind, paragraph] of Object.entries(paragraphs)) {
    assert.ok(paragraph.length > MAX_ITEM_CHARS && !paragraph.includes('\n'), kind);
    for (const [name, stream] of Object.entries(streams)) {
      const guard = fast();
      guard.observe(start('r1'));
      stream(guard, paragraph);
      assert.ok(guard.storedChars() <= MAX_ITEM_CHARS, `${kind} ${name}`);
      assert.equal((await guard.check(...ask('r1')))?.block, true, `${kind} ${name}`);
      assert.deepEqual(guard.log, [{ chars: REPEATED_CHARS, minChars: MIN_CONTEXT_CHARS }], `${kind} ${name}`);
    }
  }
  // The same paragraph followed by real context is allowed.
  const guard = fast();
  guard.observe(start('r1'));
  guard.observe(cliDelta('r1', `${PROGRESS_PARAGRAPH}${CONTEXT}`));
  assert.equal(await guard.check(...ask('r1')), undefined);
});

test('a finding dropped from a long reply is still counted once against the same finding in commentary', async () => {
  const guard = fast();
  guard.observe(start('r1'));
  guard.observe(cliCommentary('r1', 1, FINDING_72));
  // The reply repeats the finding, then only progress follows until the finding leaves the reply's tail.
  let text = `${FINDING_72}\n`;
  guard.observe(cliDelta('r1', text));
  for (const line of REPEATED_LINES.split(/(?<=\n)/u)) guard.observe(cliDelta('r1', (text += line)));
  assert.ok(!text.slice(-MAX_ITEM_CHARS).includes(FINDING_72));
  assert.equal((await guard.check(...ask('r1')))?.block, true);
  // A second distinct finding, dropped the same way from another item, adds to the count.
  guard.observe(cliCommentary('r1', 2, `Schema 22 still verifies the live build, so nothing changes until a select.\n${REPEATED_LINES}`));
  assert.equal(await guard.check(...ask('r1')), undefined);
  assert.ok(allowedByContext(guard));

  // The same finding dropped from two long items still counts once.
  const both = fast();
  both.observe(start('r2'));
  both.observe(cliCommentary('r2', 1, `${FINDING_72}\n${REPEATED_LINES}`));
  both.observe(cliDelta('r2', `${FINDING_72}\n${REPEATED_LINES}`));
  assert.equal((await both.check(...ask('r2')))?.block, true);
});

test('a check already waiting when the service stops and restarts fails open quietly, and new checks still work', async () => {
  const listeners = [], hooks = [], services = [], infos = [];
  const api = {
    runtime: { events: { onAgentEvent(listener) { listeners.push(listener); return () => listeners.splice(listeners.indexOf(listener), 1); } } },
    on(name, handler, options) { hooks.push({ name, handler, options }); },
    registerService(service) { services.push(service); },
    logger: { info: message => infos.push(message) },
  };
  registerQuestionContextOrder(api, { graceMs: 300, pollMs: 10 });
  listeners[0](start('r1'));
  const pending = hooks[0].handler(...ask('r1'));
  setTimeout(() => {
    services[0].stop();
    services[0].start();
    // The same run is seen again in the new generation, with no context.
    listeners[0](start('r1'));
  }, 30);
  assert.equal(await pending, undefined);
  assert.deepEqual(infos, []);
  // A call made after the restart belongs to the new generation and is refused and logged once.
  assert.equal((await hooks[0].handler(...ask('r1')))?.block, true);
  assert.equal(infos.length, 1);

  // A run that ends during the wait leaves the waiter stale too.
  const guard = createQuestionContextGuard({ graceMs: 300, pollMs: 10, onRefusal: () => infos.push('refused') });
  guard.observe(start('r2'));
  const ended = guard.check(...ask('r2'));
  setTimeout(() => guard.observe(end('r2')), 30);
  assert.equal(await ended, undefined);
  assert.equal(infos.length, 1);
});

// Sol round 3.
test('a runtime that shows no text before its tool calls is refused once, then the card is allowed', async () => {
  const guard = fast();
  guard.observe(start('r1'));
  assert.equal((await guard.check(...ask('r1')))?.block, true);
  // Sol retried five times with no new text. Only the first call is refused.
  for (let retry = 0; retry < 5; retry += 1) assert.equal(await guard.check(...ask('r1')), undefined, String(retry));
  assert.deepEqual(guard.log, [{ chars: 0, minChars: MIN_CONTEXT_CHARS },
    ...Array.from({ length: 5 }, () => ({ chars: 0, minChars: MIN_CONTEXT_CHARS, allowed: true }))]);
  // The allowance belongs to that run. The next turn is refused once again.
  guard.observe(end('r1'));
  guard.observe(start('r2'));
  assert.equal((await guard.check(...ask('r2')))?.block, true);
  assert.equal(await guard.check(...ask('r2')), undefined);

  // The plugin logs counts only, for the refusal and for the allowance after it.
  const listeners = [], hooks = [], infos = [];
  registerQuestionContextOrder({
    runtime: { events: { onAgentEvent(listener) { listeners.push(listener); return () => {}; } } },
    on(name, handler) { hooks.push(handler); }, logger: { info: message => infos.push(message) },
  }, { graceMs: 0, sleep: tick });
  listeners[0](start('r1'));
  assert.equal((await hooks[0](...ask('r1')))?.block, true);
  assert.equal(await hooks[0](...ask('r1')), undefined);
  assert.deepEqual(infos, [`vimicate question context order: refused ask_user before visible context (0 of ${MIN_CONTEXT_CHARS} characters)`,
    `vimicate question context order: allowed ask_user after one refusal before visible context (0 of ${MIN_CONTEXT_CHARS} characters)`]);
});

test('a check found by session reads the run that holds the session now, never a stale record', async () => {
  const log = [];
  const guard = createQuestionContextGuard({ graceMs: 300, pollMs: 10, onRefusal: info => log.push(info) });
  const loopback = [{ toolName: 'ask_user', params: {} }, { toolName: 'ask_user', runId: 'loopback-run', sessionKey: SESSION }];
  guard.observe(start('old'));
  const pending = guard.check(...loopback);
  // Sol's replay: a newer run claims the session while the old run's end is missed, then shows its context.
  setTimeout(() => {
    guard.observe(start('new'));
    guard.observe(cliDelta('new', CONTEXT));
  }, 30);
  assert.equal(await pending, undefined);
  assert.deepEqual(log, []);
  assert.equal(await guard.check(...loopback), undefined);

  // The newer run never inherits the old run's refusal, and the old run never stands in for it.
  const fresh = fast();
  fresh.observe(start('old'));
  assert.equal((await fresh.check(...loopback))?.block, true);
  fresh.observe(start('new'));
  assert.equal((await fresh.check(...loopback))?.block, true);
  assert.deepEqual(fresh.log.map(entry => entry.allowed ?? false), [false, false]);
});

test('a blank tail left by the boundary cut is not a prefix a short replacement can extend', async () => {
  // Sol's case: one long substantive sentence that ends in ". ", so the cut drops all of it.
  const files = Array.from({ length: 500 }, (_, index) => `src/module-${index}.ts`).join(', ');
  const snapshot = `The build failed on these files: ${files}. `;
  const progress = 'Checking the build log. '.repeat(Math.ceil(snapshot.length / 24) + 10);
  assert.ok(snapshot.length > MAX_ITEM_CHARS && progress.length >= snapshot.length);
  const guard = fast();
  guard.observe(start('r1'));
  guard.observe(cliDelta('r1', snapshot));
  assert.equal(guard.storedChars(), 0);
  assert.equal(await guard.check(...ask('r1')), undefined);
  guard.observe(cliDelta('r1', progress));
  assert.equal((await guard.check(...ask('r1')))?.block, true);
  // A genuine extension after the blank tail is recounted from its whole text, so the finding still counts.
  const extended = fast();
  extended.observe(start('r1'));
  extended.observe(cliDelta('r1', snapshot));
  extended.observe(cliDelta('r1', `${snapshot}Checking X.`));
  assert.equal(await extended.check(...ask('r1')), undefined);
  // A whitespace-only tail, left by a window-edge cut inside trailing spaces, is treated the same way.
  const blank = fast();
  const padded = `${CONTEXT}${' '.repeat(MAX_ITEM_CHARS + 10)}`;
  blank.observe(start('r1'));
  blank.observe(cliDelta('r1', padded));
  assert.equal(await blank.check(...ask('r1')), undefined);
  blank.observe(cliDelta('r1', `${' '.repeat(padded.length)}Checking X.`));
  assert.equal((await blank.check(...ask('r1')))?.block, true);
});

// Sol rounds 4 and 5. Each text was misread by some earlier wording rule, as progress or as context.
const SOL_EXAMPLES = {
  gerundFindings: 'Checking the logs confirmed that every queued message survived the migration. '
    + 'Running the tests proved that the old binary can still read the new database.',
  firstPersonProgress: "I'll check the build logs for the staging clone on this machine. "
    + "Then I'll run the compatibility tests on both clones before the handoff.",
  shortGerundProgress: 'Checking that the staging clone can read the database. '
    + 'Verifying whether the background service is accepting new connections.',
  shortGerundFindings: 'Running the migration preserved every queued message. Checking both snapshots exposed three duplicate rows. '
    + 'Testing the fallback reproduced the original blank screen.',
};

test('every Sol example is allowed on the first call, findings and routine progress alike', async () => {
  // The accepted trade-off: 120 characters of routine progress allow the card as findings do.
  for (const [name, text] of Object.entries(SOL_EXAMPLES)) {
    assert.ok(text.length > MIN_CONTEXT_CHARS, name);
    for (const event of [cliDelta('r1', text), cliCommentary('r1', 1, text)]) {
      const guard = fast();
      guard.observe(start('r1'));
      guard.observe(event);
      assert.equal(await guard.check(...ask('r1')), undefined, name);
      // Allowed by its text, not by the once-only release.
      assert.deepEqual(guard.log, [], name);
    }
  }
  // Distinct numbered progress lines count too. Only a repeated sentence is held to its one copy.
  const numbered = fast();
  numbered.observe(start('r1'));
  numbered.observe(cliDelta('r1', Array.from({ length: 6 }, (_, index) => `Checking file ${index} of the build tree.`).join('\n')));
  assert.equal(await numbered.check(...ask('r1')), undefined);
  const repeated = fast();
  repeated.observe(start('r1'));
  repeated.observe(cliDelta('r1', PROGRESS_PARAGRAPH));
  assert.equal((await repeated.check(...ask('r1')))?.block, true);
});
