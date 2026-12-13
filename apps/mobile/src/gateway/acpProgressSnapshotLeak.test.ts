import { describe, expect, it } from 'vitest';
import { ChatStreamAccumulator } from './chatStreamAccumulator';
import { projectRegisteredGatewayEvent, upsertLiveMessage } from './gatewayEventProjection';
import { progressDeltaToolActivity } from './progressToolDelta';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { settleRunToolMessages } from './runToolSettlement';
import { isAcpRuntime } from '../workspace/acpSessionIdentity';

// Shapes captured on 12 Dec 2026. The ACP updates come from a real Antigravity
// (`agy acp`) turn: a shell call is titled with its whole command, starts as a
// bare `(in_progress)` update, and its completed update carries the output as
// text content. acpx 0.21.1 `createToolCallEvent` writes each update as
// `<title> (<status>)[: <detail up to 500 characters>]`. OpenClaw 2026.12.7
// publishes that text for a queued follow-up with chat-broadcast
// `broadcastChatDelta`: keys runId, sessionKey, seq, state, deltaText, replace
// and a message of role and content only (checked against the installed
// module). The scripts in the affected thread ran to 107 lines, and 17 of its
// 242 tool calls had titles over 40 lines.
const sessionKey = 'agent:main:dashboard:acp-fixture';
const runId = 'run-acp-followup';
const projects = [{ sessionKey, path: '', agentRuntime: 'acp-antigravity' }];

const longScript = ['set -euo pipefail', 'RUN_DIR="/tmp/fixture/run"', '', '# Preflight', ...Array.from({ length: 60 }, (_, index) => `echo "step ${index + 1}" >> "$RUN_DIR/steps.log"`), 'python3 - "$RUN_DIR" <<\'PY\'', 'import json, sys', 'print(json.dumps({"state": "unchanged"}))', 'PY'].join('\n');
const output = 'Command exited with code 0.\n\nCommand output:\n{"state": "unchanged"}\r\n';
const readSummary = 'File sample.ts (completed): Showing lines 1-2 of 2\n1: export const answer = 42;\n2: // sample fixture file';

const chat = (payload: Record<string, unknown>) => ({ type: 'event', event: 'chat', payload: { sessionKey, runId, ...payload } });
const progress = (text: string, seq: number) => chat({ seq, state: 'delta', deltaText: text, replace: true, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const firstAnswer = (text: string, seq: number) => chat({ seq, state: 'delta', deltaText: text, message: { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1_797_044_000_000 + seq } });
const answerDelta = (deltaText: string, seq: number) => chat({ seq, state: 'delta', deltaText });
const terminal = (state: 'final' | 'aborted', text: string, seq: number) => chat({ seq, state, message: { role: 'assistant', content: [{ type: 'text', text }], timestamp: 1_797_044_300_000 }, ...(state === 'aborted' ? { stopReason: 'aborted' } : {}) });

/** The production order: normalize, project for the registered session, upsert. Returns the rows after every frame. */
function replay(frames: ReturnType<typeof chat>[]) {
  const streams = new ChatStreamAccumulator();
  let rows: WorkspaceMessage[] = [];
  return frames.map(frame => {
    const projected = projectRegisteredGatewayEvent(streams.normalize(frame), projects);
    if (projected) rows = upsertLiveMessage(rows, projected.message);
    return rows;
  });
}
const answers = (rows: WorkspaceMessage[]) => rows.filter(row => row.role === 'assistant');
const showsToolText = (rows: WorkspaceMessage[]) => rows.some(row => row.role !== 'tool' && /set -euo pipefail|Command (?:exited|output)|Showing lines|\((?:in_progress|completed|failed)\)/.test(row.text));

describe('ACP tool progress never reaches the live answer', () => {
  it('reads a tool summary whose command is longer than 40 lines', () => {
    expect(longScript.split('\n').length).toBeGreaterThan(40);
    const running = progressDeltaToolActivity(progress(`${longScript} (in_progress)`, 1).payload);
    const finished = progressDeltaToolActivity(progress(`${longScript} (completed): ${output.trim()}`, 2).payload);
    expect(running).toMatchObject({ kind: 'call', status: 'running' });
    expect(finished).toMatchObject({ kind: 'result', status: 'ok', callId: running?.callId });
  });

  it('keeps the streaming answer free of a long command and its output at every frame (queued follow-up, live)', () => {
    const steps = replay([
      progress('File sample.ts (in_progress)', 1),
      progress(readSummary, 2),
      firstAnswer('The build already succeeded.', 3),
      progress(`${longScript} (in_progress)`, 4),
      progress(`${longScript} (completed): ${output.trim()}`, 5),
      answerDelta('\n\nThe stale lock is cleared.', 6),
      progress('Run update_steps (completed)', 7),
      answerDelta('\n\nShipped.', 8),
    ]);
    for (const rows of steps) expect(showsToolText(rows)).toBe(false);
    expect(answers(steps[3]!).map(row => row.text)).toEqual(['The build already succeeded.']);
    expect(answers(steps[5]!).map(row => row.text)).toEqual(['The build already succeeded.\n\nThe stale lock is cleared.']);
    const last = steps.at(-1)!;
    expect(answers(last).map(row => row.text)).toEqual(['The build already succeeded.\n\nThe stale lock is cleared.\n\nShipped.']);
    expect(last.filter(row => row.role === 'tool').map(row => row.state)).toEqual(['complete', 'complete', 'complete']);
  });

  it('does not let an unrecognised progress snapshot become the answer or its baseline on an ACP session', () => {
    // A future acpx or Gateway wording the parser does not know.
    const unknown = `${longScript} [done] exit 0`;
    const steps = replay([
      firstAnswer('Checking the lock.', 1),
      progress(unknown, 2),
      answerDelta(' It is free.', 3),
    ]);
    expect(answers(steps[1]!).map(row => row.text)).toEqual(['Checking the lock.']);
    expect(steps[1]!.filter(row => row.role === 'tool')).toHaveLength(1);
    expect(answers(steps[2]!).map(row => row.text)).toEqual(['Checking the lock. It is free.']);
    expect(showsToolText(steps[2]!)).toBe(false);
  });

  it('does not accept the last tool summary as the reply of a run aborted before any answer text', () => {
    // 12.7 late-reply owner: with no assistant text streamed, the run buffer
    // still holds the last progress text, and the aborted terminal carries it
    // as the assistant message, this time with a timestamp.
    const summary = `${longScript} (in_progress)`;
    const steps = replay([progress(summary, 1), terminal('aborted', summary, 2)]);
    expect(answers(steps.at(-1)!)).toEqual([]);
    expect(showsToolText(steps.at(-1)!)).toBe(false);
  });

  it('settles on the final text after the run and keeps the tool rows folded (guard, passes before the fix)', () => {
    const steps = replay([
      firstAnswer('The build already succeeded.', 1),
      progress(readSummary, 2),
      terminal('final', 'The build already succeeded.\n\nShipped.', 3),
    ]);
    expect(answers(steps.at(-1)!).map(row => [row.text, row.state])).toEqual([['The build already succeeded.\n\nShipped.', 'complete']]);
    expect(showsToolText(steps.at(-1)!)).toBe(false);
  });

  it('still shows a command block as text on a session that is not ACP (guard, passes before the fix)', () => {
    const streams = new ChatStreamAccumulator();
    const frame = progress('Queued behind the current task.', 1);
    const projected = projectRegisteredGatewayEvent(streams.normalize(frame), [{ sessionKey, path: '', agentRuntime: 'codex' }]);
    expect(projected?.message).toMatchObject({ role: 'assistant', text: 'Queued behind the current task.' });
  });
  it('keeps a final reply that equals the last command block (only an unsuccessful end is blanked)', () => {
    // chat.send publishes a slash command's block through the same snapshot
    // shape on every runtime, and its final may repeat that text as the reply.
    const block = 'Session status: idle.';
    const streams = new ChatStreamAccumulator();
    streams.normalize(progress(block, 1));
    const final = streams.normalize(terminal('final', block, 2));
    expect((final.payload as { message: { content: unknown[] } }).message.content).toEqual([{ type: 'text', text: block }]);
  });

  it('settles the generic row of an unparsed ACP snapshot when the run completes', () => {
    const steps = replay([firstAnswer('Working.', 1), progress('Agent is thinking about the next step', 2)]);
    const rows = steps.at(-1)!;
    expect(rows.map(row => [row.role, row.state])).toEqual([['assistant', 'streaming'], ['tool', 'streaming']]);
    expect(settleRunToolMessages(rows, sessionKey, runId, 'completed').map(row => [row.role, row.state])).toEqual([['assistant', 'streaming'], ['tool', 'complete']]);
    expect(settleRunToolMessages(rows, sessionKey, runId, 'failed').map(row => [row.role, row.state])).toEqual([['assistant', 'streaming'], ['tool', 'error']]);
  });

  it('bounds the remembered progress snapshots per accumulator', () => {
    const streams = new ChatStreamAccumulator();
    for (let index = 0; index < 200; index += 1) streams.normalize({ ...progress('x (in_progress)', 1), payload: { ...progress('x (in_progress)', 1).payload, runId: `run-${index}` } });
    // The oldest run was evicted, so its aborted terminal keeps its text.
    const oldest = streams.normalize({ ...terminal('aborted', 'x (in_progress)', 2), payload: { ...terminal('aborted', 'x (in_progress)', 2).payload, runId: 'run-0' } });
    const newest = streams.normalize({ ...terminal('aborted', 'x (in_progress)', 2), payload: { ...terminal('aborted', 'x (in_progress)', 2).payload, runId: 'run-199' } });
    expect((oldest.payload as { message: { content: unknown[] } }).message.content).toHaveLength(1);
    expect((newest.payload as { message: { content: unknown[] } }).message.content).toEqual([]);
  });

  it('treats the generic ACP backend and named ACP harnesses as ACP, and nothing else', () => {
    expect(['acpx', 'ACPX', 'acp-antigravity', ' acp-claude '].map(isAcpRuntime)).toEqual([true, true, true, true]);
    expect(['codex', 'claude-cli', 'acp', 'acp-', '', undefined].map(isAcpRuntime)).toEqual([false, false, false, false, false, false]);
  });
});
