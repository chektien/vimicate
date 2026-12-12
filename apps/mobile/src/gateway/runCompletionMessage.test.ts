import { describe, expect, it } from 'vitest';
import { completedRunMessage, failedRunMessage, hasRenderedAssistantFinalForRun, pendingFinalRunMessage, reconcileOwnedPendingFinal, reconcileAuthoritativeActiveRunLifecycle, reconcileCompletedRunMessage, runElapsedDescription, runFinalRow, runLifecycleMessageID } from './runCompletionMessage';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { parsedTranscriptCache, serializedTranscriptCache } from './persistentTranscriptCache';

describe('native-like run completion row', () => {
  it('retires only stale pending notices and preserves an older verified completion', () => {
    const pending = pendingFinalRunMessage('one', 'old');
    const done = completedRunMessage('one', 'verified', 1000);
    expect(reconcileOwnedPendingFinal([pending, done], 'one', 'old', false)).toEqual([done]);
    expect(reconcileOwnedPendingFinal([done], 'one', 'verified', false)).toEqual([done]);
  });

  it('formats elapsed time compactly', () => {
    expect(runElapsedDescription(12_900)).toBe('12s');
    expect(runElapsedDescription(62_000)).toBe('1m 2s');
    expect(runElapsedDescription(3_600_000)).toBe('1h');
  });

  it('formats a run-owned failure without borrowing another turn', () => {
    expect(failedRunMessage('one', 'r1', 62_000, 'error: quota')).toMatchObject({
      id: runLifecycleMessageID('one', 'r1'),
      role: 'error',
      state: 'error',
      text: expect.stringContaining('Check the model usage indicator'),
      sessionKey: 'one',
      runId: 'r1',
    });
  });

  it('replaces the same run start while preserving earlier completed turns', () => {
    const first = completedRunMessage('one', 'r0', 1_000);
    const start: WorkspaceMessage = { id: runLifecycleMessageID('one', 'r1'), role: 'run', text: 'start', source: 'live', sessionKey: 'one', runId: 'r1' };
    const reconciled = reconcileCompletedRunMessage([first, start], completedRunMessage('one', 'r1', 2_500));
    expect(reconciled.map((message) => message.text)).toEqual(['✓ done in 1s', '✓ done in 2s']);
  });

  it('requires terminal assistant authority for the right run', () => {
    const answer: WorkspaceMessage = { id: 'new', role: 'assistant', text: 'new answer', runId: 'new-run' };
    expect(hasRenderedAssistantFinalForRun([{ id: 'old', role: 'assistant', text: 'older answer' }], 'new-run')).toBe(false);
    expect(hasRenderedAssistantFinalForRun([{ ...answer, state: 'streaming' }], 'new-run')).toBe(false);
    for (const state of ['complete', 'error'] as const) {
      expect(hasRenderedAssistantFinalForRun([{ ...answer, state }], 'new-run')).toBe(true);
      expect(hasRenderedAssistantFinalForRun([{ ...answer, state, runId: 'other-run' }], 'new-run')).toBe(false);
    }
  });

  it('accepts a canonical final without run metadata only inside the owned prompt turn', () => {
    const prompt: WorkspaceMessage = { id: 'prompt', role: 'user', text: 'question', source: 'local', runId: 'new-run' };
    const canonicalFinal: WorkspaceMessage = { id: 'final', role: 'assistant', text: 'answer', source: 'history' };
    expect(hasRenderedAssistantFinalForRun([prompt, canonicalFinal], 'new-run')).toBe(true);
  });

  it('takes a canonical prompt saved with only its submission key as the prompt of that run', () => {
    // After a relaunch the optimistic prompt is gone and the canonical rows name the run nowhere else.
    const page = (prompt: Record<string, unknown>, ...after: Record<string, unknown>[]) => messagesFromPayload({ sessionKey: 'one', messages: [
      { role: 'assistant', content: 'older answer', timestamp: 1 }, { role: 'user', content: 'question', timestamp: 2, ...prompt }, ...after,
    ] }, '');
    const reply = { role: 'assistant', content: 'the delayed answer', timestamp: 4 };
    const progress = { role: 'assistant', content: [{ type: 'toolCall', id: 'call-1', name: 'exec', arguments: { command: 'ls' } }], timestamp: 3 };
    expect(hasRenderedAssistantFinalForRun(page({ idempotencyKey: 'run-x:user' }, progress, reply), 'run-x')).toBe(true);
    // Another submission, a bare key or a disagreeing runId is not that run's prompt.
    for (const prompt of [{ idempotencyKey: 'run-y:user' }, { idempotencyKey: 'run-x' }, { idempotencyKey: 'run-x:user', runId: 'run-z' }]) {
      expect(hasRenderedAssistantFinalForRun(page(prompt, reply), 'run-x')).toBe(false);
    }
    // A genuinely missing final stays pending, with progress only or a reply beyond a newer prompt.
    expect(hasRenderedAssistantFinalForRun(page({ idempotencyKey: 'run-x:user' }, progress), 'run-x')).toBe(false);
    expect(hasRenderedAssistantFinalForRun(page({ idempotencyKey: 'run-x:user' }, { role: 'user', content: 'next', timestamp: 3 }, reply), 'run-x')).toBe(false);
  });

  it('refuses a reply ordered after a queued prompt that predates the run taking it', () => {
    // Wire shape of queuedPromptImport.test.ts: run-2 is accepted at T while run-1 runs and taken
    // 15 minutes later. Run-1's unattributed native final, stamped T + 1 s, can sort after it.
    const T = 1_796_484_590_212, recorded = T + 913_866;
    const owner = { role: 'user', content: 'queued', timestamp: T, idempotencyKey: 'run-2:user', provenance: { kind: 'external_user' },
      __openclaw: { id: 'owner', idempotencyKey: 'run-2:user', recordTimestampMs: recorded, transcriptPosition: { source: 'fixture', rawSeq: 90 } } };
    const native = (id: string, timestamp: number) => ({ role: 'assistant', api: 'anthropic-messages', provider: 'claude-cli', stopReason: 'end_turn',
      content: [{ type: 'text', text: `reply ${id}` }], timestamp, __openclaw: { id, importedFrom: 'claude-cli', cliSessionId: 'cli', externalId: id } });
    const page = (...after: unknown[]) => messagesFromPayload({ sessionKey: 'one', messages: [owner, ...after] }, '');
    expect(page(native('run-1-final', T + 1_000)).at(-1)?.id).toBe('run-1-final');
    expect(hasRenderedAssistantFinalForRun(page(native('run-1-final', T + 1_000)), 'run-2')).toBe(false);
    // Its own reply settles it, also one stamped within the 2 s clock skew before the record time.
    for (const at of [recorded + 20_000, recorded - 1_500]) {
      expect(hasRenderedAssistantFinalForRun(page(native('run-1-final', T + 1_000), native('run-2-final', at)), 'run-2')).toBe(true);
    }
    // Without times on both rows the order cannot be trusted, so the entry stays pending.
    const bare = (row: WorkspaceMessage) => { const { timestamp: _t, inputRecordedAtMs: _r, ...kept } = row; return kept as WorkspaceMessage; };
    const [prompt, reply] = page(native('run-2-final', recorded + 20_000));
    expect(hasRenderedAssistantFinalForRun([bare(prompt!), reply!], 'run-2')).toBe(false);
    expect(hasRenderedAssistantFinalForRun([prompt!, bare(reply!)], 'run-2')).toBe(false);
  });

  it('stops at a row that opens another turn whatever its role, but reads past mid-turn harness context', () => {
    const scheduled = (meta: Record<string, unknown>, sourceTool = 'cron') => ({ role: 'user', content: 'scheduled brief', timestamp: 5,
      provenance: { kind: 'internal_system', sourceTool }, __openclaw: { id: `input-${sourceTool}`, ...meta } });
    const page = (...after: unknown[]) => messagesFromPayload({ sessionKey: 'one', messages: [
      { role: 'user', content: 'question', timestamp: 2, idempotencyKey: 'run-x:user' }, ...after, { role: 'assistant', content: 'another reply', timestamp: 6 },
    ] }, '');
    for (const opener of [scheduled({ runId: 'cron-run', idempotencyKey: 'cron-input:user' }), scheduled({ idempotencyKey: 'cron-run:user' }),
      scheduled({ runId: 'cron-run' }), scheduled({ runId: 'recovered' }, 'main_session_restart_recovery'),
      { role: 'user', content: 'from elsewhere', timestamp: 5, provenance: { kind: 'inter_session', sourceTool: 'sessions_send' }, __openclaw: { id: 'relay', runId: 'relay-run' } }]) {
      const rows = page(opener);
      expect(rows.map(row => row.role)).toEqual(['user', opener.provenance.kind === 'inter_session' ? 'tool' : 'system', 'assistant']);
      expect(hasRenderedAssistantFinalForRun(rows, 'run-x')).toBe(false);
    }
    // Context without a turn identity of its own, or carrying this run, is part of the turn.
    for (const context of [scheduled({}, 'cli_harness_context'), scheduled({ runId: 'run-x' }, 'cli_harness_context')]) {
      expect(hasRenderedAssistantFinalForRun(page(context), 'run-x')).toBe(true);
    }
  });

  it('stops at an identity-less wake or Gateway-committed system input, but reads past keyless harness context', () => {
    // Real wire shapes from the projection tests: none carries a run, and only the dispatch has a key.
    const sessionId = '00000000-0000-4000-8000-000000000001';
    const cronBody = 'Continue the synthetic maintenance task.\nThis is an unattended scheduled run.';
    const openers: Array<[string, Record<string, unknown>, string]> = [
      ['run-less exec wake', { role: 'user', content: 'Exec failed (sample-id, code 0) :: worker started', timestamp: 5,
        provenance: { kind: 'internal_system', sourceTool: 'exec' }, __openclaw: { id: 'exec-wake' } }, 'tool'],
      ['run-less inter_session wake', { role: 'assistant', content: 'The owning project has the update.', timestamp: 5,
        provenance: { kind: 'inter_session', sourceSessionKey: 'synthetic:notes', sourceTool: 'sessions_send' }, __openclaw: { id: 'relay' } }, 'tool'],
      ['run-less inter_session wake in the user slot', { role: 'user', content: 'The owning project has the update.', timestamp: 5,
        provenance: { kind: 'inter_session', sourceSessionKey: 'synthetic:notes', sourceTool: 'sessions_send' }, __openclaw: { id: 'relay' } }, 'tool'],
      ['question dispatch', { role: 'user', content: 'Continue the synthetic follow-up question in this thread.', timestamp: 5, idempotencyKey: 'dispatch-key',
        provenance: { kind: 'internal_system', sourceTool: 'synthetic-dispatcher' }, __openclaw: { id: 'dispatch', idempotencyKey: 'dispatch-key',
          mirrorOrigin: 'codex-app-server', mirrorIdentity: 'turn:prompt', senderIsOwner: true, seq: 4, transcriptPosition: { source: 'fixture-sqlite', rawSeq: 4 } } }, 'system'],
      ['run-less restart recovery', { role: 'user', content: 'recover', timestamp: 5,
        provenance: { kind: 'internal_system', sourceTool: 'main_session_restart_recovery' }, __openclaw: { id: 'recovery' } }, 'system'],
      ['keyless cron', { role: 'assistant', content: cronBody, timestamp: 5,
        provenance: { kind: 'internal_system', sourceTool: 'cron', sourcePromptPrefix: '[cron:fixture-id Maintenance continuation]' },
        __openclaw: { id: 'scheduled-input' } }, 'system'],
      ['positioned keyless cron', { role: 'assistant', content: cronBody, timestamp: 5, provenance: { kind: 'internal_system', sourceTool: 'cron' },
        __openclaw: { id: 'scheduled-input', transcriptPosition: { source: 'fixture-sqlite', rawSeq: 10 } } }, 'system'],
    ];
    const harness = { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context.', timestamp: 3,
      provenance: { kind: 'internal_system', sourceTool: 'cli_harness_context' }, __openclaw: { id: 'sum', importedFrom: 'claude-cli', cliSessionId: 'cli', externalId: 'sum' } };
    const page = (...between: unknown[]) => messagesFromPayload({ sessionKey: 'one', sessionId, messages: [
      { role: 'user', content: 'question', timestamp: 2, idempotencyKey: 'run-x:user' }, ...between, { role: 'assistant', content: 'the woken turn’s reply', timestamp: 6 },
    ] }, '');
    const restored = (rows: WorkspaceMessage[]) => parsedTranscriptCache(serializedTranscriptCache(rows));
    for (const [name, opener, role] of openers) {
      for (const rows of [page(opener), restored(page(opener)), page(harness, opener)]) {
        expect(rows.map(row => row.role), name).toEqual([...rows.length === 4 ? ['user', 'system'] : ['user'], role, 'assistant']);
        expect(rows.find(row => row.runId), name).toBeUndefined();
        expect(hasRenderedAssistantFinalForRun(rows, 'run-x'), name).toBe(false);
      }
    }
    // A mid-turn harness summary still lets the run's real final settle, before and after cache restore.
    expect(page(harness)[1]).toMatchObject({ role: 'system' });
    expect(page(harness)[1]?.displayPosition ?? page(harness)[1]?.idempotencyKey).toBeUndefined();
    expect(hasRenderedAssistantFinalForRun(page(harness), 'run-x')).toBe(true);
    expect(hasRenderedAssistantFinalForRun(restored(page(harness)), 'run-x')).toBe(true);
    // The same wakes carrying this run's id are part of its turn.
    expect(hasRenderedAssistantFinalForRun(page({ ...openers[0]![1], __openclaw: { id: 'exec-wake', runId: 'run-x' } }), 'run-x')).toBe(true);
  });

  it('does not borrow an assistant before the owned prompt or beyond a newer prompt', () => {
    const oldAnswer: WorkspaceMessage = { id: 'old-answer', role: 'assistant', text: 'old', source: 'history' };
    const prompt: WorkspaceMessage = { id: 'prompt', role: 'user', text: 'question', source: 'local', runId: 'new-run' };
    const newerPrompt: WorkspaceMessage = { id: 'newer-prompt', role: 'user', text: 'next question', source: 'history' };
    const newerAnswer: WorkspaceMessage = { id: 'newer-answer', role: 'assistant', text: 'next answer', source: 'history' };
    expect(hasRenderedAssistantFinalForRun([oldAnswer, prompt], 'new-run')).toBe(false);
    expect(hasRenderedAssistantFinalForRun([prompt, newerPrompt, newerAnswer], 'new-run')).toBe(false);
  });

  it('does not mistake narration or tool progress for a final answer', () => {
    const prompt: WorkspaceMessage = { id: 'prompt', role: 'user', text: 'question', source: 'local', runId: 'new-run' };
    const narration: WorkspaceMessage = { id: 'narration', role: 'narration', text: 'working', source: 'live', runId: 'new-run' };
    const tool: WorkspaceMessage = { id: 'tool', role: 'tool', text: 'result', source: 'live', runId: 'new-run' };
    expect(hasRenderedAssistantFinalForRun([prompt, narration, tool], 'new-run')).toBe(false);
  });

  it('keeps missing-final recovery non-red and removes stale recovery artifacts when the authoritative run remains active', () => {
    expect(pendingFinalRunMessage('one', 'operation')).toMatchObject({ role: 'run', state: 'streaming' });
    const staleLegacy: WorkspaceMessage = { id: runLifecycleMessageID('one', 'operation'), role: 'error', text: '● incomplete after 0s · run finished without a final answer', state: 'error', runId: 'operation', sessionKey: 'one', source: 'live' };
    const real = pendingFinalRunMessage('one', 'real-run');
    const priorDone = completedRunMessage('one', 'prior-run', 2_000);
    expect(reconcileAuthoritativeActiveRunLifecycle([staleLegacy, real, priorDone], 'one', 'real-run')).toEqual([real, priorDone]);
  });
});

describe('the row that answers a run', () => {
  const at = (id: string, role: WorkspaceMessage['role'], extra: Partial<WorkspaceMessage> = {}) => ({ id, role, text: id, source: 'history', sessionKey: 'one', ...extra }) as WorkspaceMessage;

  it('takes a later reply without a run only inside the open turn and, after a key-only or queued prompt, stamped once the run took it (fails on round 3)', () => {
    const final = at('final', 'assistant', { runId: 'r1', timestamp: '60000' });
    const before = at('before', 'assistant', { timestamp: '20000' });
    const unstamped = at('unstamped', 'assistant');
    const skewed = at('skewed', 'assistant', { timestamp: '49000' });
    for (const prompt of [at('p', 'user', { idempotencyKey: 'r1:user', timestamp: '50000' }), at('p', 'user', { runId: 'r1', timestamp: '10000', inputRecordedAtMs: 50_000 })]) {
      expect(runFinalRow([prompt, final, before], 'r1')?.id).toBe('final');
      expect(runFinalRow([prompt, final, unstamped], 'r1')?.id).toBe('final');
      expect(runFinalRow([prompt, final, skewed], 'r1')?.id).toBe('skewed');
    }
    // A run-tagged prompt taken when accepted has no floor, as for the turn's first reply.
    expect(runFinalRow([at('p', 'user', { runId: 'r1', timestamp: '50000' }), final, before], 'r1')?.id).toBe('before');
    // A follow-up closes the turn before the run's own final: the next turn's reply is not the run's.
    expect(runFinalRow([at('p', 'user', { runId: 'r1' }), at('next', 'user', { runId: 'r2' }), final, unstamped], 'r1')?.id).toBe('final');
  });
});
