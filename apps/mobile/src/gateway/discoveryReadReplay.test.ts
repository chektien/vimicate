import { afterEach, expect, it, vi } from 'vitest';
import { AsyncQuestionDiscovery } from './asyncQuestionDiscovery';
import { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

// Deterministic replay of offscreen question discovery over a 28-minute busy
// window calibrated to the 11 Dec iPhone reading (reads2, main gives 393 full
// reads and 142 deltas against the device's 345 and 169): 100 census sessions,
// a census every 5 s because background sessions keep emitting
// sessions.changed, one Codex thread busy for the first 8 minutes, a Claude CLI
// subagent spawned every 4 minutes that runs for 90 s, a reconnect at 14
// minutes, a foreground at 21 minutes, and the busy Claude CLI notes thread
// selected. Codex sessions return a delta cursor, Claude CLI never does (12.7).
type Kind = 'codex' | 'cli';
type Session = { key: string; kind: Kind; updatedAt: number; rows: Record<string, unknown>[]; busyUntil: number; finalEvery: number };
const TICK_MS = 5_000;
const TICKS = 28 * 12;
const FULL_CHARS = 200_000;
const probeChars = (rows: number) => 5_000 + 1_500 * rows;
// Every raw row counts towards the 80-row read, tool calls and results included. Rows carry their write time.
const tool = (timestamp: number) => [
  { role: 'assistant', content: [{ type: 'toolCall' }], stopReason: 'toolUse', timestamp },
  { role: 'toolResult', content: 'ok', timestamp },
];
const turn = (n: number, timestamp = n * TICK_MS) => [
  { role: 'user', content: `prompt ${n}`, timestamp },
  { role: 'assistant', content: `answer ${n}`, stopReason: 'stop', timestamp },
];

function world() {
  const sessions = new Map<string, Session>();
  const add = (key: string, kind: Kind, busyUntil = 0, finalEvery = 0) => sessions.set(key, { key, kind, updatedAt: 1, rows: turn(0), busyUntil, finalEvery });
  for (let i = 0; i < 70; i++) add(`codex-idle-${i}`, 'codex');
  for (let i = 0; i < 28; i++) add(`cli-idle-${i}`, 'cli');
  add('codex-busy', 'codex', 96, 24);
  add('notes', 'cli', TICKS, 30);
  return sessions;
}

function step(sessions: Map<string, Session>, tick: number) {
  if (tick % 48 === 1) sessions.set(`subagent-${tick}`, { key: `subagent-${tick}`, kind: 'cli', updatedAt: tick * TICK_MS, rows: [], busyUntil: tick + 18, finalEvery: 0 });
  for (const session of sessions.values()) {
    if (tick > session.busyUntil) continue;
    session.updatedAt = tick * TICK_MS;
    // Codex writes each tool step as it happens. Claude CLI writes the turn when it ends.
    if (session.kind === 'codex') session.rows.push(...tool(tick * TICK_MS));
    if (session.finalEvery && tick % session.finalEvery === 0 || tick === session.busyUntil) session.rows.push(...turn(tick));
  }
}

// As on the live census, a session shows running while its run is active. Discovery's token ignores the state.
const projects = (sessions: Map<string, Session>, tick: number): WorkspaceProject[] => [...sessions.values()].map(s => ({
  id: s.key, sessionKey: s.key, sessionId: `id-${s.key}`, name: s.key, path: '', branch: '', starred: false, threadCount: 0,
  state: tick >= 1 && tick <= s.busyUntil ? 'running' : 'idle', updatedAt: s.updatedAt,
}));

/** The plugin's answer per session: no proof while a run is active (a Claude CLI turn grows its external JSONL), else a digest of the rows. */
const PROOF_CHARS_PER_KEY = 140;
async function replay(withProofs = false) {
  vi.useFakeTimers();
  const sessions = world();
  const owner = new AsyncQuestionOwner();
  const tally = { full: 0, fullChars: 0, delta: 0, deltaChars: 0, proofCalls: 0, proofChars: 0 };
  let tick = 0;
  const byClass: Record<string, number> = {};
  const note = (key: string, what: string) => {
    const name = `${key.replace(/-\d+$/, '')} ${what}`;
    byClass[name] = (byClass[name] ?? 0) + 1;
  };
  const page = (key: string) => {
    const s = sessions.get(key)!;
    tally.full++;
    tally.fullChars += FULL_CHARS;
    note(key, 'full');
    return { sessionKey: key, sessionId: `id-${key}`, messages: s.rows.slice(-80), ...(s.kind === 'codex' ? { deltaCursor: `${key}:${s.rows.length}` } : {}) };
  };
  const probe = (key: string, cursor: string) => {
    const s = sessions.get(key)!;
    const rows = s.rows.slice(Number(cursor.split(':').at(-1)));
    tally.delta++;
    tally.deltaChars += probeChars(rows.length);
    note(key, 'delta');
    if (s.kind === 'cli' || rows.length > 200) return { kind: 'reset' };
    return { kind: 'delta', messages: rows, deltaCursor: `${key}:${s.rows.length}`, sessionInfo: { sessionId: `id-${key}` } };
  };
  const proofs = async (keys: string[]) => {
    tally.proofCalls++;
    tally.proofChars += 60 + PROOF_CHARS_PER_KEY * keys.length;
    return new Map(keys.flatMap(key => {
      const s = sessions.get(key)!;
      return tick >= 1 && tick <= s.busyUntil ? [] : [[key, { sessionId: `id-${key}`, proof: `${s.rows.length}`.padStart(64, '0') }] as const];
    }));
  };
  const discovery = new AsyncQuestionDiscovery(async key => page(key), rows => owner.observe(rows), async (key, cursor) => probe(key, cursor),
    withProofs ? proofs : undefined);
  let connection = 1;
  let scene = 1;
  const context = () => ({ revision: `connection-${connection}:scene-${scene}`, connection, selectedSessionKey: 'notes', owns: () => true, ownerGeneration: () => owner.factGeneration });
  const settle = async () => {
    for (let i = 0; i < 60; i++) await Promise.resolve();
  };
  try {
    discovery.reconcile(projects(sessions, tick), context());
    await settle();
    for (tick = 1; tick <= TICKS; tick++) {
      await vi.advanceTimersByTimeAsync(TICK_MS);
      if (tick === TICKS / 2) connection++;
      if (tick === TICKS * 3 / 4) scene++;
      step(sessions, tick);
      discovery.reconcile(projects(sessions, tick), context());
      await settle();
    }
    return { tally, byClass };
  } finally {
    discovery.retire();
    vi.useRealTimers();
  }
}

afterEach(() => {
  vi.useRealTimers();
});

it('replays a busy 28-minute window: discovery reads every census that moved a session clock (main)', async () => {
  const { tally, byClass } = await replay();
  // Sweeps (cold start, then Claude CLI sessions on the reconnect and the foreground) cost 154 full reads.
  // Census-driven reads of busy threads are 97 (Codex) + 142 (subagents) = 239. Rounds 1 and 2 cut those to
  // 70 by probing a moved clock, accepting tool-only deltas and waiting 15 s per session. Each of those hid a
  // question in Sol's round 2 review (asyncQuestionDiscoveryCensus.test.ts), so round 3 keeps main's reads.
  expect(tally).toEqual({ full: 393, fullChars: 78_600_000, delta: 142, deltaChars: 710_000, proofCalls: 0, proofChars: 0 });
  expect(byClass).toEqual({ 'codex-idle full': 70, 'cli-idle full': 84, 'codex-busy full': 97, 'subagent full': 142, 'codex-busy delta': 2, 'codex-idle delta': 140 });
});

it('replays the same window with Gateway completeness proofs: an unchanged session is not read again, a changed one still is (BUG-337)', async () => {
  const { tally, byClass } = await replay(true);
  // Sweeps no longer reread idle sessions whose proof is unchanged: Claude CLI idle 84 to 28 (cold start only) and the
  // Codex idle delta probes 140 to 0. A finished subagent is read once more at the first sweep after its run, because
  // its last read happened while the run was active and had no proof (142 to 138). Busy sessions read on every census
  // that moved their clock, as on main, and are not asked for a proof while the census shows them running. A proof is
  // taken when its session gets a read slot, one call for the sessions starting together, so 304 calls carry about 61,000
  // characters (round 1 batched a whole reconcile at once: 193 calls, 86,000 characters, but decided on proofs up to 10 s old).
  expect(tally).toEqual({ full: 333, fullChars: 66_600_000, delta: 2, deltaChars: 10_000, proofCalls: 304, proofChars: 61_080 });
  expect(byClass).toEqual({ 'codex-idle full': 70, 'cli-idle full': 28, 'codex-busy full': 97, 'subagent full': 138, 'codex-busy delta': 2 });
});
