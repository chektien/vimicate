import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

export const textOf = message => (Array.isArray(message.content) ? message.content.filter(part => part.type === 'text').map(part => part.text).join('') : String(message.content ?? ''));

/** The stored entry JSON of `sessionKey`, read-only from the main agent database, in every table that keeps entries by key. */
function storedEntryRows(stateDir, sessionKey) {
  const database = new DatabaseSync(path.join(stateDir, 'agents/main/agent/openclaw-agent.sqlite'), { readOnly: true });
  try {
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(({ name }) => name).filter(name => {
      const columns = database.prepare(`PRAGMA table_info(${JSON.stringify(name)})`).all().map(column => column.name);
      return columns.includes('session_key') && columns.includes('entry_json');
    });
    assert.ok(tables.length > 0, 'the agent database keeps entries by session key');
    return tables.flatMap(name => database.prepare(`SELECT entry_json FROM ${JSON.stringify(name)} WHERE session_key = ?`).all(sessionKey).map(row => row.entry_json));
  } finally { database.close(); }
}
const storedEntries = (stateDir, sessionKey) => storedEntryRows(stateDir, sessionKey).join('\n');
/** The start time native stores on the entry of `sessionId`. 12.6 `sessions.describe` no longer returns it. */
const storedStart = (stateDir, sessionKey, sessionId) => storedEntryRows(stateDir, sessionKey).map(text => JSON.parse(text))
  .find(entry => entry?.sessionId === sessionId)?.sessionStartedAt;

/**
 * The plugin read and write surface after run truth: archived family pages, CLI history boundaries, the
 * registry, narration, files and host health. Runs over the started Gateway with the people runChecks made.
 * Returns the family readers the reach measurement reuses.
 */
export async function checkPluginSurface({ alice, admin, reader, unscoped, raw, until, pass, bill, expected, dirs, talk, visible, activeKey, described, pinned, pinnedId, authProfileId, shareReset }) {
  // Archived pages against the seeded rows.
  // The family generation the readers send. A reset of the family (#212899 below) moves it, and later readers follow.
  let family = { contract: 'sqlite-family-v1', stableSessionKey: expected.key, expectedCurrentSessionId: expected.current, expectedCurrentSessionStartedAtMs: 9000 };
  if (talk) {
    for (const [method, params] of [['vimicate.talk.route.read', { sessionKey: visible }], ['vimicate.history.family', { ...family, mode: 'segments', cursor: 0, limit: 128 }]]) {
      const frame = await raw(unscoped, method, params);
      assert.deepEqual([frame.ok, frame.error?.code], [false, 'FORBIDDEN'], method);
    }
  }
  const readSegments = () => alice.call('vimicate.history.family', { ...family, mode: 'segments', cursor: 0, limit: 128 });
  let census = await readSegments();
  const archives = Object.entries(expected.archives);
  assert.deepEqual(census.segments.map(segment => segment.sessionId), [...archives.map(([sessionId]) => sessionId), expected.current]);
  const pageParams = (order, offset, limit) => ({ ...family, mode: 'page', familyToken: census.familyToken, sessionId: census.segments[order].sessionId, segmentOrder: order, sourceRevision: census.segments[order].sourceRevision, offset, limit });
  const archivedRows = async (order, limit, seeded) => {
    const rows = [], starts = [];
    for (let offset = 0; ;) {
      const page = await alice.call('vimicate.history.family', pageParams(order, offset, limit));
      starts.push(offset);
      assert.equal(page.totalMessages, seeded.length);
      rows.unshift(...page.messages.map(message => [message.__openclaw?.id, message.role, textOf(message)]));
      if (!page.hasMore) break;
      assert.ok(page.nextOffset > offset);
      offset = page.nextOffset;
    }
    assert.deepEqual(rows, seeded, `limit ${limit}`);
    assert.deepEqual(starts, Array.from({ length: Math.ceil(seeded.length / limit) }, (_, i) => i * limit), `limit ${limit}`);
  };
  for (const limit of [1, 2, 3, 16]) for (const [order, [, seeded]] of archives.entries()) await archivedRows(order, limit, seeded);
  pass('archived pages match the seeded rows at page sizes 1, 2, 3 and 16');
  for (const [change, pattern] of [[{ familyToken: 'x'.repeat(43) }, /stale/], [{ expectedCurrentSessionStartedAtMs: 8999 }, /generation changed/], [{ sessionId: archives[1][0] }, /selector/], [{ offset: -1 }, /offset/]]) {
    const frame = await raw(alice, 'vimicate.history.family', { ...pageParams(0, 0, 2), ...change });
    assert.equal(frame.ok, false);
    assert.match(frame.error.message, pattern);
  }
  pass('a stale token, a stale epoch, a wrong selector and a bad offset are refused');

  // Entries carrying a private CLI history boundary read like any other, and no reply echoes it.
  if (expected.cliBoundary) {
    const [boundaryFamily, boundaryPinned] = expected.cliBoundary.keys;
    assert.equal(boundaryFamily, expected.key);
    assert.equal(boundaryPinned, pinned);
    // The census names the boundary entry as the current segment, and an archived page is admitted against it.
    const boundaryReplies = [census, await alice.call('vimicate.registry.read', {}), await bill(admin, [pinned]), await admin.call('vimicate.runs.read', { sessionKey: expected.key }),
      await alice.call('vimicate.history.family', pageParams(archives.length - 1, 0, 16))];
    assert.equal(boundaryReplies[1].currentSessionGenerations[expected.key].sessionId, expected.current);
    assert.deepEqual(boundaryReplies[2], [{ sessionKey: pinned, found: true, sessionId: pinnedId, authProfileId, authProfileSource: 'user' }]);
    assert.equal(boundaryReplies[3].session.sessionId, expected.current);
    assert.equal(boundaryReplies[0].segments.at(-1).sessionId, expected.current);
    assert.equal(boundaryReplies[4].totalMessages, archives.at(-1)[1].length);
    for (const reply of boundaryReplies) assert.doesNotMatch(JSON.stringify(reply), new RegExp(`${expected.cliBoundary.fingerprint}|cliHistoryBoundary`, 'u'));
    pass('entries carrying a CLI history boundary read like any other and no reply echoes it');
  }

  // Registry.
  const entry = { threadID: visible, parentProjectID: 'fixture', label: 'Visible', state: 'active', order: 1, currentBinding: { backend: 'openclaw', stableSessionKey: visible, state: 'current', sessionID: 'client-claim' }, bindings: [] };
  const upsert = { contract: 'host-current-v1', mode: 'upsert', entries: [entry] };
  assert.equal((await alice.call('vimicate.registry.updateThreads', upsert)).outcome, 'updated');
  const stored = await alice.call('vimicate.registry.read', {});
  assert.equal(JSON.parse(stored.threads.json).threads[0].currentBinding.sessionID, described.sessionId);
  const denied = await raw(reader, 'vimicate.registry.updateThreads', upsert);
  assert.equal(denied.ok, false);
  assert.match(JSON.stringify(denied.error), /operator\.write/);
  await admin.call('sessions.reset', { key: visible });
  const before = stored.currentSessionGenerations[visible];
  const reset = await until('reset generation', () => alice.call('vimicate.registry.read', {}), value => {
    const now = value.currentSessionGenerations[visible];
    return now && (now.sessionId !== before.sessionId || now.sessionStartedAtMs !== before.sessionStartedAtMs);
  });
  const currentId = reset.currentSessionGenerations[visible].sessionId;
  assert.equal(JSON.parse(reset.threads.json).threads[0].currentBinding.sessionID, currentId);
  pass('registry stores the native generation, refuses a read-only caller and follows a reset');
  if (shareReset) {
    // 2026.12.5 #212899: a reset ends public sharing. Publish the family session, whose archives were seeded, so the
    // reset takes that branch. Then the old generation must be refused, and the census and archived rows must be
    // served for the new generation with its new token, so a family reader that kept the old generation fails.
    // The seeded entry dates from 1970, so native session maintenance has archived it and a reset would be refused.
    // Restore it natively first, on the same session.
    await admin.call('sessions.patch', { key: expected.key, expectedSessionId: expected.current, archived: false });
    assert.equal((await admin.call('sessions.describe', { key: expected.key })).session.sessionId, expected.current);
    const published = await admin.call('session.publicShare.set', { sessionKey: expected.key, expectedSessionId: expected.current, enabled: true });
    const share = published.publicShare?.token;
    assert.match(share ?? '', /^v1\./u);
    assert.match(storedEntries(dirs.state, expected.key), /"publicShare"/u, 'the share is stored on the family entry');
    // The census and a page with the generation and token from before the reset.
    census = await readSegments();
    const oldFamily = family, oldPage = pageParams(0, 0, 16);
    await admin.call('sessions.reset', { key: expected.key });
    // 12.5 and 12.6 reset in place. The session id stays, a reset boundary is appended, and the start time and
    // lifecycle revision move, so the family generation the readers send changes. The native start time is read from
    // the stored entry, because 12.6 `sessions.describe` no longer returns it.
    assert.equal((await admin.call('sessions.describe', { key: expected.key })).session.sessionId, expected.current);
    const nativeStart = await until('native family reset', async () => storedStart(dirs.state, expected.key, expected.current) ?? null,
      start => Number.isSafeInteger(start) && start !== 9000);
    const next = await until(`family reset generation (native start ${nativeStart})`, async () => (await alice.call('vimicate.registry.read', {})).currentSessionGenerations[expected.key] ?? null,
      generation => generation?.sessionStartedAtMs === nativeStart);
    assert.equal(next.sessionId, expected.current);
    await until('share ended', async () => storedEntries(dirs.state, expected.key), text => !/"publicShare"/u.test(text));
    // The old generation is refused for the census and for a page, and the old token is refused on the new generation.
    for (const [params, pattern] of [[{ ...oldFamily, mode: 'segments', cursor: 0, limit: 128 }, /generation changed/u], [oldPage, /generation changed/u],
      [{ ...oldPage, expectedCurrentSessionId: next.sessionId, expectedCurrentSessionStartedAtMs: next.sessionStartedAtMs }, /stale/u]]) {
      const frame = await raw(alice, 'vimicate.history.family', params);
      assert.equal(frame.ok, false, JSON.stringify(params.mode));
      assert.match(frame.error.message, pattern);
    }
    family = { ...family, expectedCurrentSessionId: next.sessionId, expectedCurrentSessionStartedAtMs: next.sessionStartedAtMs };
    census = await readSegments();
    assert.deepEqual([census.currentSessionId, census.currentSessionStartedAtMs], [next.sessionId, next.sessionStartedAtMs]);
    assert.notEqual(census.familyToken, oldPage.familyToken);
    // The seeded archives keep their order and rows under the new token, and the reset session is current.
    assert.deepEqual(census.segments.map(segment => [segment.sessionId, segment.state]),
      [...archives.map(([sessionId]) => [sessionId, 'archived']), [next.sessionId, 'current']]);
    for (const [order, [, seeded]] of archives.entries()) await archivedRows(order, 16, seeded);
    const previous = await alice.call('vimicate.history.family', pageParams(archives.length - 1, 0, 16));
    const replies = [census, previous, await admin.call('vimicate.runs.read', { sessionKey: expected.key }), await bill(admin, [expected.key]),
      await alice.call('vimicate.registry.read', {})];
    assert.equal(replies[2].session.sessionId, next.sessionId);
    assert.deepEqual([replies[3][0].found, replies[3][0].sessionId], [true, next.sessionId]);
    assert.deepEqual(replies[4].currentSessionGenerations[expected.key], next);
    for (const reply of replies) assert.doesNotMatch(JSON.stringify(reply), new RegExp(`${share.slice(0, 40).replace(/[.]/gu, '\\.')}|publicShare`, 'u'));
    pass('a reset of the seeded family ends its public share (#212899), the old generation and token are refused, and the census, archived rows, run truth, billing and the registry follow the new generation');
  }

  // Narration.
  await alice.call('fixture.preamble', { sessionKey: visible, sessionId: currentId, runId: 'fixture-run', text: 'Isolated preamble' });
  const narration = await until('narration', () => alice.call('vimicate.narration.page', { contract: 'shared-narration-v1', stableSessionKey: visible, sessionId: currentId, cursor: 0, limit: 128 }), page => page.records.length > 0);
  assert.deepEqual(narration.records.map(record => [record.text, record.runId]), [['Isolated preamble', 'fixture-run']]);
  pass('narration is recorded from the native event bus and paged');

  // Files.
  const project = { projectId: 'fixture', path: 'guide.md' }, location = { location: 'project', ...project };
  assert.deepEqual((await alice.call('vimicate.projectFiles.list', { projectId: 'fixture', path: '' })).entries.map(file => [file.name, file.kind]), [['guide.md', 'text']]);
  assert.equal((await alice.call('vimicate.projectFiles.read', project)).text, '# fixture guide\n');
  assert.equal((await alice.call('vimicate.files.resolve', { sourcePath: path.join(dirs.project, 'guide.md'), projectId: 'fixture' })).path, 'guide.md');
  const file = await alice.call('vimicate.files.read', location);
  const chunk = await alice.call('vimicate.files.exportChunk', { ...location, size: file.size, mtimeMs: file.mtimeMs, offset: 0 });
  assert.equal(Buffer.from(chunk.dataBase64, 'base64').toString(), '# fixture guide\n');
  for (const escape of ['../../state/openclaw.json', '/etc/hosts']) assert.equal((await raw(alice, 'vimicate.projectFiles.read', { projectId: 'fixture', path: escape })).ok, false);
  pass('files list, read, resolve and export, and traversal is refused');

  // Host health from delivered WebSocket responses.
  const health = () => alice.call('vimicate.host.health', {}), counts = [];
  const first = await health();
  assert.deepEqual([first.historySamples5m, first.historyP90Ms5m], [0, null]);
  counts.push(first.historySamples5m);
  await sleep(300);
  for (let i = 0; i < 6; i++) await alice.call('chat.history', { sessionKey: activeKey, limit: 20 });
  counts.push((await until('six samples', health, value => value.historySamples5m >= 6)).historySamples5m);
  await readSegments();
  await alice.call('sessions.list', {});
  const seven = await until('seven samples', health, value => value.historySamples5m >= 7);
  await sleep(500);
  counts.push((await health()).historySamples5m);
  assert.deepEqual(counts, [0, 6, 7], 'one sample per delivered chat.history or family response, and nothing else');
  assert.ok(Number.isFinite(seven.historyP90Ms5m) && Number.isFinite(seven.gatewayStallMaxMs5m));
  assert.ok(seven.top.length <= 3 && seven.top.every(item => !item.name.includes('/')));
  assert.equal((await raw(alice, 'vimicate.host.health', { sessionKey: visible })).ok, false);
  pass('host health rises from delivered history responses only', { samples: counts, p90Ms: seven.historyP90Ms5m, stallMs: seven.gatewayStallMaxMs5m, pressure: seven.memoryPressure, top: seven.top.length });
  return { readSegments, pageParams };
}
