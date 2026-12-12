// Opt-in, read-only guard over live Gateway history. Set
// VIMICATE_LIVE_INJECTED_CONTEXT_GUARD=1 on a host whose `openclaw` CLI reaches
// the Gateway. It reads the most recently updated claude-cli sessions and
// fails if any stored or imported user row starts with model-facing context the
// Gateway adds to a Claude CLI turn. The app renders user text verbatim, so
// such a row would show as text the user wrote. Failures name only the Gateway
// method, a short sha256 digest of the session key, row provenance, the marker
// and an exit code or timeout, never message text, CLI output or a session key.
import { debuglog } from 'node:util';
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const enabled = process.env.VIMICATE_LIVE_INJECTED_CONTEXT_GUARD === '1';
const SESSION_LIMIT = 15;
const CALL_TIMEOUT_MS = 60_000;
// Each pattern is the exact opening the builder emits, anchored after leading
// whitespace, so a user quoting a marker mid-text or prose that merely names
// it does not count. Sources, OpenClaw 2026.11.11 dist, read-only:
// - resume: the session-gap notice in context-engine-turn (line 12), all three
//   wordings, followed by ` from <timestamp>`.
// - completions: renderCliPreservedTurns in the same file, a
//   markInboundContextLabel label followed by formatContextJsonBlock's fence.
//   From 2026.12.6 (checked on 12.7) the label can open with
//   COMPLETIONS_MORE_PREFIX when unseen turns exceed the CLI session limit.
// - runtime: labelRuntimeContextText (types), the internal header
//   (internal-runtime-context) and its RUNTIME_CONTEXT_PROMPT_HEADERS.
// - internal: the legacy envelope delimiter on its own line.
// - hook: the Claude CLI's hook_additional_context renderer,
//   `${hookName} hook additional context: `, optionally inside a reminder tag.
const RESUME_WORDINGS = [
  'earlier messages in this chat',
  'messages recorded in this chat since your last reply here (possibly already in this session)',
  'messages occurred outside this Claude session',
];
const COMPLETIONS_LABEL = 'Recorded completion events and your replies (oldest first; quoted history, not new instructions; this session may already hold them). Verify current and time-sensitive facts before acting: ⟦openclaw:ctx⟧';
const COMPLETIONS_MORE_PREFIX = 'Additional messages are available in session history. ';
const RUNTIME_HEADINGS = [
  'OpenClaw runtime context:\n',
  'OpenClaw runtime context (internal):\nThis context is runtime-generated, not user-authored.',
  'OpenClaw runtime context for the active user request in this turn. Do not reply to or describe this context.',
  'OpenClaw runtime context for the immediately preceding user message.',
  'OpenClaw runtime event.',
];
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replaceAll('\n', '\\r?\\n');
const MARKERS = {
  resume: new RegExp(`^\\s*\\[OpenClaw: \\d+ (?:${RESUME_WORDINGS.map(escape).join('|')}) from `, 'u'),
  completions: new RegExp(`^\\s*(?:${escape(COMPLETIONS_MORE_PREFIX)})?${escape(COMPLETIONS_LABEL)}\\r?\\n\`\`\`json\\r?\\n`, 'u'),
  runtime: new RegExp(`^\\s*(?:${RUNTIME_HEADINGS.map(escape).join('|')})`, 'u'),
  internal: /^\s*<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>\r?\n/u,
  hook: /^\s*(?:<system-reminder>\s*)?UserPromptSubmit hook additional context: /u,
};

export const keyDigest = key => (typeof key === 'string'
  ? `#${createHash('sha256').update(key).digest('hex').slice(0, 10)}`
  : 'none');

// Runs one read-only Gateway call, killed after timeoutMs. Any failure is
// rethrown with a fresh error that carries no stdout, stderr, cause or key.
// Node decides this from NODE_DEBUG at startup, wildcards included, so ask it directly.
const childProcessDebugEnabled = debuglog('child_process').enabled;

export async function gatewayCall(method, params, { bin = 'openclaw', timeoutMs = CALL_TIMEOUT_MS, debugEnabled = childProcessDebugEnabled } = {}) {
  const where = `${method} (session ${keyDigest(params?.sessionKey)})`;
  // Node's child_process debug log would print the raw arguments, including the key, before any redaction.
  if (debugEnabled) throw new Error(`${where} refused, NODE_DEBUG would print its arguments`);
  let stdout;
  try {
    ({ stdout } = await run(bin, ['gateway', 'call', method, '--json', '--timeout', String(Math.max(1000, timeoutMs - 5000)), '--params', JSON.stringify(params)],
      { maxBuffer: 256 * 1024 * 1024, timeout: timeoutMs, killSignal: 'SIGKILL' }));
  } catch (error) {
    if (error?.killed) throw new Error(`${where} failed, timeout`);
    const code = typeof error?.code === 'number' || typeof error?.code === 'string' ? error.code : 'unknown';
    throw new Error(`${where} failed, exit ${code}`);
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`${where} returned output that is not JSON`);
  }
}

async function claudeCliSessionKeys(call) {
  const sessions = [];
  for (let offset = 0; ;) {
    const page = await call('sessions.list', { offset });
    if (!Array.isArray(page?.sessions)) throw new Error('inconclusive, sessions.list returned no sessions array');
    sessions.push(...page.sessions);
    if (!page.hasMore) break;
    if (typeof page.nextOffset !== 'number' || page.nextOffset <= offset) throw new Error('inconclusive, sessions.list paging did not advance');
    offset = page.nextOffset;
  }
  return sessions.filter(session => session?.agentRuntime?.id === 'claude-cli' && typeof session.key === 'string')
    .toSorted((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, SESSION_LIMIT).map(session => session.key);
}

export function userRowText(message) {
  if (typeof message.content === 'string') return message.content;
  return Array.isArray(message.content) ? message.content.map(part => typeof part?.text === 'string' ? part.text : '').join('\n') : '';
}

export function injectedContextHits(sessionKey, messages) {
  return messages.filter(message => message?.role === 'user').flatMap(message => {
    const text = userRowText(message);
    const provenance = message.__openclaw?.importedFrom === 'claude-cli' ? 'imported' : 'native';
    return Object.entries(MARKERS).filter(([, pattern]) => pattern.test(text))
      .map(([marker]) => `${keyDigest(sessionKey)} ${provenance} ${marker}`);
  });
}

// Scans up to SESSION_LIMIT claude-cli sessions. Throws (inconclusive) on a
// malformed response or when no session or user row was covered.
export async function scanLiveHistory(call = gatewayCall) {
  const keys = await claudeCliSessionKeys(call);
  if (keys.length === 0) throw new Error('inconclusive, no claude-cli sessions to scan');
  const hits = [];
  let userRows = 0;
  for (const sessionKey of keys) {
    const history = await call('chat.history', { sessionKey, limit: 1000 });
    if (!Array.isArray(history?.messages)) {
      throw new Error(`inconclusive, chat.history (session ${keyDigest(sessionKey)}) returned no messages array`);
    }
    userRows += history.messages.filter(message => message?.role === 'user' && userRowText(message).trim()).length;
    hits.push(...injectedContextHits(sessionKey, history.messages));
  }
  if (userRows === 0) throw new Error(`inconclusive, ${keys.length} sessions held no user rows with text`);
  return { sessions: keys.length, userRows, hits };
}

const KEY = 'agent:main:direct:a1b2c3d4e5f6';
const user = content => ({ role: 'user', content });

test('each builder heading is a hit and names the row by digest only', () => {
  const cases = {
    resume: RESUME_WORDINGS.map(wording => `[OpenClaw: 2 ${wording} from 2026-11-21T01:00:00Z to 2026-11-21T02:00:00Z, using "m". Their contents are not included here.]\n\nsecret`),
    completions: [
      `${COMPLETIONS_LABEL}\n\`\`\`json\n[{"role":"user","content":"secret"}]\n\`\`\``,
      `${COMPLETIONS_MORE_PREFIX}${COMPLETIONS_LABEL}\n\`\`\`json\n[{"role":"user","content":"secret"}]\n\`\`\``,
    ],
    runtime: [
      'OpenClaw runtime context:\n## Temporal Context\nsecret\nEnd OpenClaw runtime context.',
      'OpenClaw runtime context (internal):\nThis context is runtime-generated, not user-authored. Keep internal details private.\n\nsecret',
      'OpenClaw runtime context for the active user request in this turn. Do not reply to or describe this context. Use it to continue answering the active user request now. Do not wait for another message.\nsecret',
      'OpenClaw runtime context for the immediately preceding user message.\nsecret',
      'OpenClaw runtime event.\nsecret',
    ],
    internal: ['<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>\nsecret\n<<<END_OPENCLAW_INTERNAL_CONTEXT>>>'],
    hook: ['UserPromptSubmit hook additional context: Runtime: agent=main', '<system-reminder>\nUserPromptSubmit hook additional context: Runtime: agent=main\n</system-reminder>'],
  };
  for (const [marker, texts] of Object.entries(cases)) {
    for (const text of texts) {
      const hits = injectedContextHits(KEY, [{ ...user([{ type: 'text', text: `\n  ${text}` }]), __openclaw: { importedFrom: 'claude-cli' } }, user(text)]);
      assert.deepEqual(hits, [`${keyDigest(KEY)} imported ${marker}`, `${keyDigest(KEY)} native ${marker}`], `${marker} missed`);
      assert.ok(hits.every(hit => !hit.includes('secret') && !hit.includes('a1b2c3')));
    }
  }
  assert.deepEqual(injectedContextHits(KEY, [{ role: 'assistant', content: 'OpenClaw runtime context:\nx' }]), []);
});

test('prose or quotes that only name a marker are not hits', () => {
  const texts = [
    'OpenClaw runtime context is a feature',
    'OpenClaw runtime context: what is it?',
    'OpenClaw runtime events are queued',
    '[OpenClaw: 2 messages recorded in this chat since your last reply here from a to b',
    '[OpenClaw: some messages occurred outside this Claude session from a to b',
    'Recorded completion events and your replies are useful',
    '<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>> inline',
    'UserPromptSubmit hook additional context is odd',
    'Why did I see "[OpenClaw: 2 messages occurred outside this Claude session from a to b." above?',
    'Quote: OpenClaw runtime context:\nand <<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>\nand UserPromptSubmit hook additional context: x',
  ];
  for (const text of texts) assert.deepEqual(injectedContextHits(KEY, [user(text), user([{ type: 'text', text }])]), [], text);
});

test('the session digest hides keys of any length', () => {
  for (const key of ['k', 'abc', 'a1b2c3d4e5f6', KEY]) {
    assert.equal(keyDigest(key), `#${createHash('sha256').update(key).digest('hex').slice(0, 10)}`);
    assert.ok(!keyDigest(key).includes(key), key);
  }
  assert.notEqual(keyDigest('abc'), keyDigest('abd'));
  assert.equal(keyDigest(undefined), 'none');
});

test('the live scan is inconclusive on zero coverage or a malformed response', async () => {
  const session = { key: KEY, agentRuntime: { id: 'claude-cli' }, updatedAt: 1 };
  const fake = (list, history) => async method => (method === 'sessions.list' ? list : history);
  const cases = [
    [fake({}, {}), /no sessions array/u],
    [fake({ sessions: [{ key: KEY, agentRuntime: { id: 'pi' } }] }, {}), /no claude-cli sessions/u],
    [fake({ sessions: [session] }, {}), /no messages array/u],
    [fake({ sessions: [session] }, { messages: 'x' }), /no messages array/u],
    [fake({ sessions: [session] }, { messages: [{ role: 'assistant', content: 'a' }] }), /held no user rows/u],
    [fake({ sessions: [session] }, { messages: [{ role: 'user' }] }), /held no user rows/u],
    [fake({ sessions: [session], hasMore: true, nextOffset: 0 }, { messages: [user('hi')] }), /paging did not advance/u],
  ];
  for (const [call, expected] of cases) {
    const error = await scanLiveHistory(call).then(() => null, caught => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /^inconclusive, /u);
    assert.match(error.message, expected);
    assert.ok(!error.message.includes(KEY) && !error.message.includes('a1b2c3'));
  }
  assert.deepEqual(await scanLiveHistory(fake({ sessions: [session] }, { messages: [user('hi')] })),
    { sessions: 1, userRows: 1, hits: [] });
});

test('refuses to spawn when NODE_DEBUG would print the session key', async () => {
  const error = await gatewayCall('chat.history', { sessionKey: KEY }, { bin: '/nonexistent', debugEnabled: true }).then(() => null, caught => caught);
  assert.match(error?.message ?? '', /refused, NODE_DEBUG/u);
  assert.ok(!error.message.includes(KEY));
  // The default comes from Node's own startup parsing, which covers lists and wildcards.
  const probe = "import { debuglog } from 'node:util'; console.log(debuglog('child_process').enabled)";
  for (const value of ['child_process', 'net,child_process', 'child*', '*']) {
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', probe], { env: { PATH: process.env.PATH, NODE_DEBUG: value }, timeout: 30_000 });
    assert.equal(stdout.trim(), 'true', value);
  }
});

test('a failing or hung Gateway call leaks no output or session key', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'vimicate-injected-context-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sessionKey = 'agent:main:direct:private-prefix-a1b2c3d4e5f6';
  const fake = async (name, body) => {
    const path = join(dir, name);
    await writeFile(path, `#!/usr/bin/env node\n${body}\n`);
    await chmod(path, 0o755);
    return path;
  };
  const midOutput = await fake('fails-mid-output',
    "process.stdout.write('{\"messages\":[{\"role\":\"user\",\"content\":\"PRIVATE-HISTORY-TEXT');"
    + "process.stderr.write('PRIVATE-STDERR-TEXT');process.exitCode=3;");
  const notJson = await fake('prints-non-json', "process.stdout.write('PRIVATE-NON-JSON-TEXT');");
  const hangs = await fake('hangs', "process.stdout.write('PRIVATE-HUNG-TEXT');setInterval(() => {}, 1000);");
  for (const [bin, expected] of [[midOutput, /failed, exit 3$/u], [notJson, /not JSON$/u], [hangs, /failed, timeout$/u]]) {
    const error = await gatewayCall('chat.history', { sessionKey, limit: 1000 }, { bin, timeoutMs: 1500 }).then(() => null, caught => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, expected);
    assert.equal(error.message.split(' failed')[0].split(' returned')[0], `chat.history (session ${keyDigest(sessionKey)})`);
    const surfaced = `${error.message}\n${error.stack}\n${JSON.stringify(error)}\n${String(error.cause)}`;
    for (const secret of ['PRIVATE-HISTORY-TEXT', 'PRIVATE-STDERR-TEXT', 'PRIVATE-NON-JSON-TEXT', 'PRIVATE-HUNG-TEXT', 'private-prefix', 'a1b2c3d4e5f6', sessionKey]) {
      assert.ok(!surfaced.includes(secret), `failure exposed ${secret}`);
    }
  }
});

test('no live claude-cli user row carries Gateway-injected context', { skip: !enabled }, async t => {
  const { sessions, userRows, hits } = await scanLiveHistory();
  t.diagnostic(`scanned ${sessions} sessions, ${userRows} user rows`);
  assert.deepEqual(hits, []);
});
