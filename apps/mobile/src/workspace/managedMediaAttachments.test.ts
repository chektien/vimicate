import { describe, expect, it, vi } from 'vitest';
import { messagesFromPayload } from './historyMessageProjection';
import { decorateGatewayMedia } from '../gateway/gatewayMedia';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import { latestHistoryWindow, olderHistoryWindow } from '../gateway/historyWindow';
import { projectRegisteredGatewayEvent } from '../gateway/gatewayEventProjection';
import { flushBufferedLiveMessages, LiveMessagePublicationBuffer } from '../gateway/liveMessagePublication';
import { projectTranscriptDisplayGroups } from '../transcript/transcriptDisplayProjection';
import { cachedGatewayImageSource, invalidateGatewayImageSource } from '../transcript/gatewayImageSource';
import type { WorkspaceAttachment, WorkspaceMessage } from './workspaceTypes';

// Synthetic message-tool delivery: OpenClaw's managed outgoing media builder
// wraps a document in one singular `attachment` record beside the text part.
const sessionKey = 'synthetic';
const sessionId = '33333333-3333-4333-8333-333333333333';
const runId = 'synthetic-media-run';
const answer = 'The requested file is attached.';
const url = '/api/chat/media/outgoing/synthetic/synthetic/full';
const docx = { type: 'attachment', attachment: { artifactId: 'artifact_managed_media_synthetic', url, kind: 'document', label: 'x.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sizeBytes: 45022 } };
const wrapped = (label: string, mimeType: string, kind = 'document', artifactId = 'artifact_managed_media_synthetic') =>
  ({ type: 'attachment', attachment: { ...docx.attachment, artifactId, kind, label, mimeType } });
const parts: Array<[string, Record<string, unknown>, Partial<WorkspaceAttachment>]> = [
  ['DOCX document', docx, { filename: 'x.docx', mimeType: docx.attachment.mimeType }],
  ['PDF document', wrapped('x.pdf', 'application/pdf'), { filename: 'x.pdf', mimeType: 'application/pdf' }],
  ['TXT document', wrapped('x.txt', 'text/plain'), { filename: 'x.txt', mimeType: 'text/plain' }],
  ['wrapped image', wrapped('x.png', 'image/png', 'image', 'artifact_managed_image_synthetic'), { filename: 'x.png', mimeType: 'image/png', artifactId: 'artifact_managed_image_synthetic' }],
  ['audio block', { type: 'audio', artifactId: 'artifact_managed_media_synthetic', url, openUrl: url, fileName: 'x.m4a', mimeType: 'audio/mp4', sizeBytes: 45022 }, { filename: 'x.m4a', mimeType: 'audio/mp4' }],
  ['video block', { type: 'video', artifactId: 'artifact_managed_media_synthetic', url, openUrl: url, fileName: 'x.mp4', mimeType: 'video/mp4', sizeBytes: 45022 }, { filename: 'x.mp4', mimeType: 'video/mp4' }],
  ['image block', { type: 'image', artifactId: 'artifact_managed_image_synthetic', url, openUrl: url, alt: 'x.png', mimeType: 'image/png', width: 2, height: 1, sizeBytes: 45022 }, { filename: 'x.png', mimeType: 'image/png', artifactId: 'artifact_managed_image_synthetic', pixelWidth: 2, pixelHeight: 1 }],
];

function turn(part: Record<string, unknown>) {
  return [
    { role: 'assistant', api: 'anthropic-messages', provider: 'claude-cli', stopReason: 'tool_use', timestamp: 1700000001000,
      content: [
        { type: 'toolcall', id: 'send', name: 'mcp__openclaw__message', arguments: { action: 'send', final: true, message: answer } },
        { type: 'tool_result', tool_use_id: 'send', name: 'mcp__openclaw__message', content: [{ type: 'text', text: 'Sent visible reply.' }] },
      ],
      __openclaw: { id: 'native-send', importedFrom: 'claude-cli', cliSessionId: '44444444-4444-4444-8444-444444444444', externalId: 'native-send' } },
    { role: 'assistant', api: 'openclaw-transcript', provider: 'openclaw', model: 'delivery-mirror', stopReason: 'stop', timestamp: 1700000002000,
      content: [{ type: 'text', text: answer }, part], idempotencyKey: `${runId}:message-tool:fingerprint:mcp-send`,
      __openclaw: { id: 'mirror', runId, transcriptPosition: { source: 'synthetic', rawSeq: 10 } } },
    { role: 'assistant', api: 'cli', provider: 'anthropic', model: 'claude-synthetic', stopReason: 'stop', timestamp: 1700000003000,
      content: [{ type: 'text', text: answer }], __openclaw: { id: 'result', runId, transcriptPosition: { source: 'synthetic', rawSeq: 11 } } },
  ];
}
const project = (part: Record<string, unknown>, rows = turn(part)) => messagesFromPayload({ sessionKey, sessionId, messages: rows });
const visible = (rows: WorkspaceMessage[]) => projectTranscriptDisplayGroups(rows)
  .filter(row => row.role === 'assistant').map(row => ({ text: row.text, files: (row.attachments ?? []).map(file => file.filename) }));
const decorate = (rows: WorkspaceMessage[]) => decorateGatewayMedia(rows, 'wss://gateway.example/socket', 'synthetic-credential', sessionKey);
const restore = (rows: WorkspaceMessage[]) => parsedTranscriptCache(serializedTranscriptCache(rows));
function receive(rows: WorkspaceMessage[], content: unknown) {
  const projected = projectRegisteredGatewayEvent({ event: 'chat', payload: { sessionKey, sessionId, runId, state: 'final', message: { content, timestamp: 1700000002000 } } },
    [{ sessionKey, path: '', agentRuntime: 'claude-cli' }]);
  expect(projected).not.toBeNull();
  const buffer = new LiveMessagePublicationBuffer(); buffer.enqueue(projected!.message);
  flushBufferedLiveMessages(buffer, (_key, action) => { rows = action(rows); });
  return rows;
}

describe('managed message-tool media in a delivered reply', () => {
  it.each(parts)('keeps the %s beside the delivered text with its label, size and artifact identity', (_name, part, expected) => {
    const rows = project(part);
    const mirror = rows.find(row => row.id === 'mirror')!;
    expect(mirror.text).toBe(answer);
    expect(mirror.attachments).toEqual([expect.objectContaining({ artifactId: 'artifact_managed_media_synthetic', byteCount: 45022, uri: url, ...expected })]);
    // The text-only CLI result is still the delivered reply's alias, so the
    // reply and its file show once.
    expect(visible(rows)).toEqual([{ text: answer, files: [expected.filename] }]);
  });

  it.each(parts)('scopes the %s to the paired Gateway and its own session, not a public link', (_name, part) => {
    const [attachment] = decorate(project(part)).find(row => row.id === 'mirror')!.attachments!;
    expect(new URL(attachment!.uri!).origin).toBe('https://gateway.example');
    expect(attachment).toMatchObject({ uri: `https://gateway.example${url}`, artifactSessionKey: sessionKey,
      headers: { Authorization: 'Bearer synthetic-credential', 'x-openclaw-requester-session-key': sessionKey } });
  });

  it.each(parts)('restores the %s from cache and older/latest pages without its credential', (_name, part, expected) => {
    const rows = decorate(project(part));
    const serialized = serializedTranscriptCache(rows);
    expect(serialized).not.toContain('synthetic-credential');
    const restored = parsedTranscriptCache(serialized);
    expect(restored.find(row => row.id === 'mirror')?.attachments).toEqual([expect.objectContaining({
      artifactId: expected.artifactId ?? 'artifact_managed_media_synthetic', artifactSessionKey: sessionKey,
      filename: expected.filename, mimeType: expected.mimeType, byteCount: 45022, uri: `https://gateway.example${url}` })]);
    const before = project(part, turn(part).slice(0, 2)); const after = project(part, turn(part).slice(2));
    const shown = [{ text: answer, files: [expected.filename] }];
    expect(visible(olderHistoryWindow(before, after, sessionKey))).toEqual(shown);
    expect(visible(latestHistoryWindow(restore(after), restore(before), sessionKey))).toEqual(shown);
    expect(visible(latestHistoryWindow(project(part), restored, sessionKey))).toEqual(shown);
  });

  it.each(parts)('shows the %s from a live final and converges with the saved reply on refresh', (_name, part, expected) => {
    let rows = receive([], [{ type: 'text', text: answer }, part]);
    expect(rows.at(-1)?.attachments?.map(file => file.filename)).toEqual([expected.filename]);
    expect(rows.at(-1)?.attachments?.[0]?.artifactId).toBe(expected.artifactId ?? 'artifact_managed_media_synthetic');
    for (let refresh = 0; refresh < 2; refresh++) rows = latestHistoryWindow(project(part), restore(rows), sessionKey);
    expect(visible(rows)).toEqual([{ text: answer, files: [expected.filename] }]);
  });

  it('resolves a wrapped managed image only through the scoped artifact owner', async () => {
    const [attachment] = decorate(project(parts[3]![1])).find(row => row.id === 'mirror')!.attachments!;
    const resolve = vi.fn(async () => ({ uri: `https://gateway.example${url}?mediaTicket=synthetic-ticket` }));
    const fetcher = vi.fn(async (input: string) => input.includes('mediaTicket=synthetic-ticket')
      ? new Response(new Uint8Array([137, 80, 78, 71])) : new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', fetcher); invalidateGatewayImageSource(attachment!);
    try {
      expect(await cachedGatewayImageSource(attachment!, resolve)).toEqual({ uri: 'data:image/png;base64,iVBORw==' });
      expect(resolve).toHaveBeenCalledWith('artifact_managed_image_synthetic', sessionKey, expect.any(AbortSignal));
      expect(fetcher).toHaveBeenCalledOnce();
    } finally { invalidateGatewayImageSource(attachment!); vi.unstubAllGlobals(); }
  });

  it.each<[string, Record<string, unknown>]>([
    ['failed preparation', { type: 'attachment_error', attachment: { code: 'delivery-failed', kind: 'document', label: 'x.docx', mimeType: docx.attachment.mimeType } }],
    ['unsupported kind', { type: 'attachment', attachment: { ...docx.attachment, kind: 'archive' } }],
    ['missing capability', { type: 'attachment', attachment: { ...docx.attachment, url: undefined } }],
    ['undeclared wrapper', { type: 'text', text: '', attachment: docx.attachment }],
    ['audio without capability', { type: 'audio', fileName: 'x.m4a', mimeType: 'audio/mp4', data: 'AAAA' }],
  ])('does not invent a file card for %s', (_name, part) => {
    const rows = project(part);
    expect(rows.find(row => row.id === 'mirror')?.attachments).toBeUndefined();
    expect(visible(rows)).toEqual([{ text: answer, files: [] }]);
  });
});
