import { describe, expect, it } from 'vitest';
import fixture from './claudeHistoryFixture.json';
import { type WorkspaceMessage } from '../workspace/workspaceTypes';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import { sameTranscriptPublication } from '../gateway/transcriptPublicationEquality';
import { projectClaudeHistoryDeliveries } from './claudeHistoryPresentation';
const CLI_SESSION_ID = '00000000-0000-4000-8000-000000000114';

function example() {
  return [...messagesFromPayload({ ...fixture, messages: fixture.imported }),
    ...messagesFromPayload({ ...fixture, messages: fixture.canonical })];
}

function nativePrompt(overrides: Record<string, unknown> = {}) {
  return messagesFromPayload({ ...fixture, messages: [{
    role: 'user', content: 'Isolated named-skill read fixture.', timestamp: 1767225602055,
    __openclaw: {
      id: 'native-user', importedFrom: 'claude-cli',
      cliSessionId: CLI_SESSION_ID, externalId: 'native-user',
    },
    ...overrides,
  }] })[0]!;
}

describe('explicit native CLI and aggregate delivery presentation', () => {
  it('keeps the native step identities at the canonical prompt/answer slot, without mutating source history', () => {
    const rows = example(); const before = JSON.stringify(rows);
    const result = projectClaudeHistoryDeliveries(rows);
    expect(result.map(r => r.role)).toEqual(['user', 'narration', 'tool', 'tool', 'assistant']);
    expect(result[1]).toBe(rows[0]); expect(result.at(-1)).toBe(rows[3]);
    expect(projectClaudeHistoryDeliveries(result)).toBe(result);
    expect(JSON.stringify(rows)).toBe(before);
  });

  it('publishes one user row when the matched native CLI delivery repeats its canonical prompt', () => {
    const rows = [nativePrompt(), ...example()];
    const projected = projectClaudeHistoryDeliveries(rows);
    expect(projected.filter(row => row.role === 'user')).toEqual([
      expect.objectContaining({ id: '00000000-0000-4000-b000-000000000162', idempotencyKey: 'vimicate-provider-fixture-cli-run:user' }),
    ]);
    expect(projectClaudeHistoryDeliveries(projected)).toBe(projected);
    const restored = parsedTranscriptCache(serializedTranscriptCache(rows));
    expect(projectClaudeHistoryDeliveries(restored).filter(row => row.role === 'user')).toHaveLength(1);
  });

  it('preserves unproven or ambiguous repeated native user rows', () => {
    const canonical = example();
    const controls = [
      nativePrompt({ content: 'same words, different input' }),
      { ...nativePrompt(), cliProvenance: { kind: 'claude-native' as const, sessionId: '11111111-1111-4111-8111-111111111111', externalId: 'native-user' } },
      { ...nativePrompt(), sessionKey: 'other' },
      { ...nativePrompt(), transcriptSessionId: '11111111-1111-4111-8111-111111111111' },
      { ...nativePrompt(), attachments: [{ id: 'image', filename: 'image.png', mimeType: 'image/png' }] },
    ];
    for (const row of controls) expect(projectClaudeHistoryDeliveries([row, ...canonical])).toContain(row);
    const first = nativePrompt(); const second = { ...nativePrompt(), id: 'native-user-two',
      cliProvenance: { kind: 'claude-native' as const, sessionId: CLI_SESSION_ID, externalId: 'native-user-two' } };
    const ambiguous = projectClaudeHistoryDeliveries([first, second, ...canonical]);
    expect(ambiguous).toContain(first); expect(ambiguous).toContain(second);
  });

  it('does not project across an unmatched native input or boundary in the delivery window', () => {
    for (const extra of [nativePrompt({ content: 'A different input' }),
      { ...nativePrompt(), role: 'boundary' as const },
      { ...nativePrompt(), runId: 'other-run' }]) {
      const rows = [extra, ...example()];
      expect(projectClaudeHistoryDeliveries(rows)).toBe(rows);
    }
  });

  const controls: Array<[string, (rows: WorkspaceMessage[]) => WorkspaceMessage[]]> = [
    ['native page only', rows => rows.slice(0, 4)],
    ['aggregate page only', rows => rows.slice(4)],
    ['incomplete native turn', rows => rows.filter((_, i) => i !== 3)],
    ['missing provenance', rows => rows.map(({ cliProvenance: _, ...row }) => row)],
    ['another concrete generation', rows => rows.map((row, i) => i < 4 ? { ...row, transcriptSessionId: '11111111-1111-4111-8111-111111111111' } : row)],
    ['another stable route', rows => rows.map((row, i) => i < 4 ? { ...row, sessionKey: 'other' } : row)],
    ['conflicting explicit run', rows => rows.map((row, i) => i === 0 ? { ...row, runId: 'another' } : row)],
    ['an unmatched prompt as the previous positioned row', rows => rows.map(row => row.role === 'user' ? { ...row, idempotencyKey: 'other-run:user' } : row)],
    ['wrong aggregate protocol key', rows => rows.map(row => row.cliProvenance?.kind === 'claude-aggregate' ? { ...row, idempotencyKey: 'generic-assistant' } : row)],
    ['extra native answer', rows => [{ ...rows[0]!, id: 'extra', text: 'Different native output', cliProvenance: { kind: 'claude-native', sessionId: '00000000-0000-4000-8000-000000000114', externalId: 'extra' } }, ...rows]],
    ['two native sources match', rows => [...rows.slice(0, 4).map(row => ({ ...row, id: `second-${row.id}`, cliProvenance: { kind: 'claude-native' as const, sessionId: '11111111-1111-4111-8111-111111111111', externalId: `second-${row.id.split('#tool-')[0]}` } })), ...rows]],
    ['native media is not redundant text', rows => rows.map((row, i) => i === 0 ? { ...row, attachments: [{ id: 'image', filename: 'image.png', mimeType: 'image/png' }] } : row)],
    ['aggregate media is not redundant text', rows => rows.map(row => row.cliProvenance?.kind === 'claude-aggregate' ? { ...row, attachments: [{ id: 'image', filename: 'image.png', mimeType: 'image/png' }] } : row)],
    ['a different canonical turn intervenes', rows => [...rows.map(row => row.cliProvenance?.kind === 'claude-aggregate' ? { ...row, displayPosition: { ...row.displayPosition!, rawSeq: 95 } } : row), { ...rows[4]!, id: 'different-prompt', idempotencyKey: 'other:user', displayPosition: { ...rows[4]!.displayPosition!, rawSeq: 94 } }]],
  ];
  for (const [name, change] of controls) it(`preserves ${name}`, () => {
    const rows = change(example()); expect(projectClaudeHistoryDeliveries(rows)).toBe(rows);
  });

  it('retains validated provenance across cache and publishes metadata-only hydration', () => {
    const rows = example(); const restored = parsedTranscriptCache(serializedTranscriptCache(rows));
    expect(restored.map(r => r.cliProvenance)).toEqual(rows.map(r => r.cliProvenance));
    expect(projectClaudeHistoryDeliveries(restored).map(r => r.id)).toEqual(projectClaudeHistoryDeliveries(rows).map(r => r.id));
    expect(sameTranscriptPublication(rows, rows.map(({ cliProvenance: _, ...row }) => row))).toBe(false);
    const invalid = parsedTranscriptCache(JSON.stringify([{ ...rows[0], cliProvenance: { kind: 'claude-native', sessionId: 'not-a-session', externalId: 'id' } }]));
    expect(invalid[0]?.cliProvenance).toBeUndefined();
  });

  // A claude-cli turn that a background task woke has no prompt row, so each
  // saved aggregate stayed beside the `※` commentary it repeats, for short
  // and long runs alike.
  describe('a turn a background task woke, with no prompt row', () => {
    // A woken turn is commentary only: every text step stops for a tool call.
    // Move the fixture's last text step before its final tool call.
    const commentaryOnly = (rows: WorkspaceMessage[]) => {
      const natives = rows.filter(row => row.cliProvenance?.kind === 'claude-native');
      const lastText = natives.filter(row => row.role !== 'tool').at(-1)!; const lastTool = natives.filter(row => row.role === 'tool').at(-1)!;
      return rows.map(({ cliEndTurn: _endTurn, ...row }) => (row.id === lastText.id ? { ...row, cliToolUse: true as const, timestamp: String(Number(lastTool.timestamp) - 1) } : row) as WorkspaceMessage);
    };
    // The previous turn's saved reply bounds the start, as in a real page.
    const wake = () => { const rows = commentaryOnly(example().filter(row => row.role !== 'user')); const aggregate = rows.find(row => row.cliProvenance?.kind === 'claude-aggregate')!;
      return [{ ...aggregate, id: 'previous-aggregate', idempotencyKey: 'cli-assistant:previous', text: 'Earlier turn', cliProvenance: { kind: 'claude-aggregate' as const, runId: 'previous' },
        displayPosition: { ...aggregate.displayPosition!, rawSeq: 90 }, timestamp: '1' }, ...rows]; };
    const aggregateOf = (rows: WorkspaceMessage[]) => rows.find(row => row.cliProvenance?.kind === 'claude-aggregate')!;

    it('retires the aggregate and keeps the native steps', () => {
      const rows = wake(); const aggregate = aggregateOf(rows.slice(1));
      const projected = projectClaudeHistoryDeliveries(rows);
      expect(projected).not.toContain(aggregate);
      expect(projected.filter(row => row.cliProvenance?.kind === 'claude-native')).toHaveLength(4);
      // Commentary only: the last text step becomes the reply, shown once.
      const texts = projected.filter(row => row.cliProvenance?.kind === 'claude-native' && row.role !== 'tool');
      expect(texts.at(-1)!.role).toBe('assistant');
      expect(projectClaudeHistoryDeliveries(projected)).toBe(projected);
    });

    it('is bounded by the previous positioned row, and keeps the aggregate when the page starts inside the turn', () => {
      const rows = wake(); const aggregate = aggregateOf(rows.slice(1));
      const late = [{ ...rows[0]!, timestamp: String(Number(aggregate.timestamp) - 1) }, ...rows.slice(1)];
      expect(projectClaudeHistoryDeliveries(late)).toContain(aggregate);
      expect(projectClaudeHistoryDeliveries(rows.slice(1))).toContain(aggregate);
      expect(projectClaudeHistoryDeliveries(rows)).not.toContain(aggregate);
    });

    it('retires a one-part prompt-less aggregate and one longer than five minutes, but keeps prompted turns as before', () => {
      const rows = wake(); const aggregate = aggregateOf(rows.slice(1));
      const native = rows.find(row => row.cliProvenance?.kind === 'claude-native' && row.role !== 'tool' && row.text.trim())!;
      const tool = rows.find(row => row.role === 'tool' && Number(row.timestamp) > Number(native.timestamp))!;
      const single = [rows[0]!, native, tool, { ...aggregate, text: native.text }];
      const projected = projectClaudeHistoryDeliveries(single);
      expect(projected.some(row => row.id === aggregate.id)).toBe(false);
      expect(projected.find(row => row.id === native.id)?.role).toBe('assistant');
      const late = rows.map(row => row === aggregate ? { ...row, timestamp: String(Number(row.timestamp) + 654_000) } : row);
      expect(projectClaudeHistoryDeliveries(late).some(row => row.id === aggregate.id)).toBe(false);
      // A prompted turn keeps its five-minute bound and two-step minimum, as before.
      const prompted = example().map(row => row.cliProvenance?.kind === 'claude-aggregate' ? { ...row, timestamp: String(Number(row.timestamp) + 654_000) } : row);
      expect(projectClaudeHistoryDeliveries(prompted)).toBe(prompted);
    });

    it('keeps a prompt-less aggregate when a text step did not stop for a tool call (max_tokens)', () => {
      const rows = wake(); const lastText = rows.filter(row => row.cliProvenance?.kind === 'claude-native' && row.role !== 'tool').at(-1)!;
      const truncated = rows.map(row => row.id === lastText.id ? (({ cliToolUse: _tool, ...rest }) => rest)(row) as WorkspaceMessage : row);
      expect(projectClaudeHistoryDeliveries(truncated)).toBe(truncated);
    });

    it('keeps a prompt-less aggregate when a step is a finished reply that may be distinct', () => {
      const rows = wake().map(row => row.cliProvenance?.kind === 'claude-native' && row.role !== 'tool' ? (({ cliToolUse: _tool, ...rest }) => ({ ...rest, cliEndTurn: true as const }))(row) as WorkspaceMessage : row);
      expect(projectClaudeHistoryDeliveries(rows)).toBe(rows);
    });

    it('bounds the turn by stored rows, even when an earlier delivery row is folded', async () => {
      const presentation = await import('./claudeHistoryPresentation');
      const rows = wake();
      // The bounding row is a stored result that message-tool folding hides; the
      // aggregate must still see it as the turn start.
      const folded = rows.map((row, i) => i === 0 ? { ...row, deliveryProvenance: { kind: 'cli-result' as const, runId: 'previous' }, runId: 'previous' } : row);
      const projected = presentation.projectClaudeHistoryDeliveries(folded);
      expect(projected.some(row => row.id === aggregateOf(rows.slice(1)).id)).toBe(false);
      // Without any earlier stored row, the aggregate is kept.
      expect(presentation.projectClaudeHistoryDeliveries(rows.slice(1))).toContain(aggregateOf(rows.slice(1)));
    });

    it('keeps the aggregate when an unpositioned boundary or footer falls inside the members', () => {
      const rows = wake(); const aggregate = aggregateOf(rows.slice(1));
      const natives = rows.filter(row => row.cliProvenance?.kind === 'claude-native');
      const mid = String(Math.floor((Number(natives[0]!.timestamp) + Number(natives.at(-1)!.timestamp)) / 2));
      for (const fence of [{ id: 'compaction', role: 'boundary' as const, text: 'compacted', source: 'history' as const, sessionKey: aggregate.sessionKey!, timestamp: mid },
        { id: 'live-run-earlier', role: 'run' as const, text: 'done', state: 'complete' as const, sessionKey: aggregate.sessionKey!, runId: 'earlier', timestamp: mid },
        { id: 'session-failure:earlier', role: 'error' as const, text: 'Run failed', state: 'error' as const, sessionKey: aggregate.sessionKey!, timestamp: mid },
        { id: 'other-session-reply', role: 'assistant' as const, text: 'Another reply', source: 'history' as const, sessionKey: aggregate.sessionKey!, timestamp: mid }]) {
        const fenced = [...rows, fence];
        expect(projectClaudeHistoryDeliveries(fenced)).toContain(aggregate);
      }
    });

    it('never treats a truncated cache preview as an exact match', async () => {
      const { CACHED_PREVIEW_NOTICE } = await import('../gateway/sealedRunRetirement');
      const rows = wake().map(row => row.cliProvenance?.kind === 'claude-aggregate' && row.id !== 'previous-aggregate' ? { ...row, text: `${row.text}${CACHED_PREVIEW_NOTICE}` } : row);
      expect(projectClaudeHistoryDeliveries(rows)).toBe(rows);
    });

    it('keeps an aggregate whose text is not exactly the native join', () => {
      const rows = wake().map(row => row.cliProvenance?.kind === 'claude-aggregate' ? { ...row, text: `${row.text} more` } : row);
      expect(projectClaudeHistoryDeliveries(rows)).toBe(rows);
    });
  });
});
