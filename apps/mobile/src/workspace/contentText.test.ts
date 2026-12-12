import { describe, expect, it } from 'vitest';
import { parsedTranscriptCache, serializedTranscriptCache } from '../gateway/persistentTranscriptCache';
import { projectGatewayEvent, upsertLiveMessage } from '../gateway/gatewayEventProjection';
import { messageByApplyingRecovery, recoveredAssistantContent } from '../gateway/messageRecovery';
import { buildVisibleTranscriptRenderRows } from '../transcript/transcriptVisibleRows';
import { hasRenderedAssistantFinalForRun } from '../gateway/runCompletionMessage';
import { mergeLatestHistory } from '../gateway/historyPagination';
import { omittedAttachmentNote } from '../transcript/omittedAttachmentNote';
import { contentText, omittedAttachments } from './contentText';
import { gatewayContentText, messagesFromPayload } from './historyMessageProjection';

// Shape of an ACP assistant turn whose Markdown file links OpenClaw turned into
// attachments: each link left a gap between text parts, and the files it
// could not attach trail the message as attachment_error parts.
const document = (label: string) => ({ type: 'attachment', attachment: { artifactId: `artifact_${label}`, url: `/api/chat/media/outgoing/fixture/${label}/full`, kind: 'document', label, mimeType: 'text/markdown', sizeBytes: 10 } });
const failed = (label: string) => ({ type: 'attachment_error', attachment: { code: 'unsupported-format', kind: 'document', label } });
const content = [
  { type: 'thinking', thinking: 'Reading the workspace.' },
  { type: 'text', text: 'There are zero runtime circular imports, and' },
  { type: 'text', text: 'plus' },
  { type: 'text', text: 'already decouple cursor movement.\n\n#### A. Break the render cascade\nDevice evidence in' },
  document('CURRENT_STATUS.md'),
  { type: 'text', text: 'recorded 172 JS stalls. The root cause sits in' },
  { type: 'text', text: 'and' },
  { type: 'text', text: '.\n-' },
  { type: 'text', text: 'aggregates 11 slices (for example' },
  { type: 'text', text: ').' },
  failed('AppShell.tsx'), failed('useGatewayWorkspace.ts'), failed('AppShell.tsx'), failed('TranscriptPane.tsx'),
];
const joined = 'There are zero runtime circular imports, and plus already decouple cursor movement.\n\n#### A. Break the render cascade\nDevice evidence in recorded 172 JS stalls. The root cause sits in and.\n- aggregates 11 slices (for example).';

describe('assistant content text', () => {
  it('reads split assistant parts as one continuous text and keeps the paragraphs the model wrote', () => {
    expect(contentText(content, 'inline')).toBe(joined);
    expect(gatewayContentText(content)).toBe(joined);
  });

  it('keeps a line break where a tool or reasoning part separates two text parts', () => {
    expect(contentText([{ type: 'text', text: 'Checking the log.' }, { type: 'toolCall', id: 'call-1', name: 'exec', arguments: {} }, { type: 'text', text: 'Found it.' }], 'inline')).toBe('Checking the log.\nFound it.');
    expect(contentText([{ type: 'text', text: 'Before' }, { type: 'thinking', thinking: 'x' }, { type: 'text', text: 'after' }], 'inline')).toBe('Before\nafter');
  });

  it('adds no space where a part already carries one', () => {
    expect(contentText([{ type: 'text', text: 'Read ' }, { type: 'text', text: 'the guide' }, { type: 'text', text: ' now' }], 'inline')).toBe('Read the guide now');
  });

  it('leaves line joining unchanged for user, tool and system records', () => {
    expect(contentText([{ type: 'text', text: 'context' }, { type: 'text', text: 'prompt' }], 'lines')).toBe('context\nprompt');
  });

  it('names each file the runtime could not attach once', () => {
    expect(omittedAttachments(content)).toEqual([
      { label: 'AppShell.tsx', reason: 'unsupported format' },
      { label: 'useGatewayWorkspace.ts', reason: 'unsupported format' },
      { label: 'TranscriptPane.tsx', reason: 'unsupported format' },
    ]);
    expect(omittedAttachments([{ type: 'attachment_error', attachment: { code: 'Weird Code!', label: 'x.bin' } }])).toEqual([{ label: 'x.bin', reason: 'unavailable' }]);
    expect(omittedAttachments([{ type: 'attachment_error', attachment: { code: 'unsupported-format' } }])).toEqual([]);
  });

  it('projects the history row with continuous text, the delivered document and the muted omission note', () => {
    const [row] = messagesFromPayload({ sessionKey: 'agent:main:fixture', messages: [{ role: 'assistant', id: 'acp-1', content }] });
    expect(row).toMatchObject({ role: 'assistant', text: joined, omittedAttachments: omittedAttachments(content) });
    expect(row?.attachments?.map(attachment => attachment.filename)).toEqual(['CURRENT_STATUS.md']);
    expect(omittedAttachmentNote(row?.omittedAttachments)).toBe('not shown · unsupported format: AppShell.tsx, useGatewayWorkspace.ts, TranscriptPane.tsx');
  });

  it('keeps a reply whose only content is an omitted attachment visible', () => {
    const [row] = messagesFromPayload({ sessionKey: 'agent:main:fixture', messages: [{ role: 'assistant', id: 'acp-2', content: [failed('notes.docx')] }] });
    expect(row).toMatchObject({ role: 'assistant', text: '', omittedAttachments: [{ label: 'notes.docx', reason: 'unsupported format' }] });
  });

  it('keeps user prompt parts on separate lines and never marks omissions on a user row', () => {
    const [row] = messagesFromPayload({ sessionKey: 'agent:main:fixture', messages: [{ role: 'user', id: 'user-1', content: [{ type: 'text', text: 'first' }, { type: 'text', text: 'second' }, failed('a.bin')] }] });
    expect(row?.text).toBe('first\nsecond');
    expect(row).not.toHaveProperty('omittedAttachments');
  });

  it('projects the live final reply the same way as its history row', () => {
    const live = projectGatewayEvent({ event: 'chat', payload: { sessionKey: 'agent:main:fixture', runId: 'run-1', state: 'final', message: { role: 'assistant', content } } }, 'agent:main:fixture')?.message;
    expect(live).toMatchObject({ text: joined, omittedAttachments: omittedAttachments(content) });
  });

  it('restores the omission note from the transcript cache', () => {
    const [row] = messagesFromPayload({ sessionKey: 'agent:main:fixture', messages: [{ role: 'assistant', id: 'acp-1', content }] });
    const [cached] = parsedTranscriptCache(serializedTranscriptCache([row!]));
    expect(cached?.omittedAttachments).toEqual(row?.omittedAttachments);
  });

  it('shows an omission-only reply live and as a visible transcript row', () => {
    const live = projectGatewayEvent({ event: 'chat', payload: { sessionKey: 'agent:main:fixture', runId: 'run-2', state: 'final', message: { role: 'assistant', content: [failed('notes.docx')] } } }, 'agent:main:fixture')?.message;
    expect(live).toMatchObject({ role: 'assistant', text: '', omittedAttachments: [{ label: 'notes.docx', reason: 'unsupported format' }] });
    const [row] = messagesFromPayload({ sessionKey: 'agent:main:fixture', messages: [{ role: 'assistant', id: 'acp-3', content: [failed('notes.docx')] }] });
    const rendered = buildVisibleTranscriptRenderRows([row!], new Set());
    expect(rendered.filter(entry => entry.message.id === 'acp-3' && entry.lastInMessage)).toHaveLength(1);
  });

  it('keeps a control sentinel sent as its own part on its own line, so the reply stays silent', () => {
    const parts = [{ type: 'text', text: 'Checked the log.' }, { type: 'text', text: 'NO_REPLY' }];
    expect(gatewayContentText(parts)).toBe('Checked the log.\nNO_REPLY');
    const live = projectGatewayEvent({ event: 'chat', payload: { sessionKey: 'agent:main:fixture', runId: 'run-3', state: 'final', message: { role: 'assistant', content: parts } } }, 'agent:main:fixture')?.message;
    expect(live?.text).not.toContain('NO_REPLY');
    expect(live).toMatchObject({ controlSilenced: true });
  });

  it('keeps the omission note when a full response is recovered', () => {
    const preview = { id: 'acp-4', role: 'assistant' as const, text: 'The root cause sits in…(truncated)', recovery: { sourceMessageId: 'acp-4', state: 'available' as const } };
    const recovered = recoveredAssistantContent({ message: { role: 'assistant', content } });
    const applied = messageByApplyingRecovery(preview, recovered.text, recovered.attachments, recovered.omittedAttachments);
    expect(applied).toMatchObject({ text: joined, omittedAttachments: omittedAttachments(content), recovery: { state: 'recovered' } });
  });

  it('counts an omission-only final as the run\'s answer', () => {
    const live = projectGatewayEvent({ event: 'chat', payload: { sessionKey: 'agent:main:fixture', runId: 'run-4', state: 'final', message: { role: 'assistant', content: [failed('notes.docx')] } } }, 'agent:main:fixture')!.message;
    expect(hasRenderedAssistantFinalForRun([live], 'run-4')).toBe(true);
  });

  it('keeps a CRLF control sentinel part on its own line', () => {
    const parts = [{ type: 'text', text: 'Checked the log.' }, { type: 'text', text: 'NO_REPLY\r\n' }];
    const live = projectGatewayEvent({ event: 'chat', payload: { sessionKey: 'agent:main:fixture', runId: 'run-5', state: 'final', message: { role: 'assistant', content: parts } } }, 'agent:main:fixture')?.message;
    expect(live?.text).not.toContain('NO_REPLY');
    expect(live).toMatchObject({ controlSilenced: true });
  });

  it('keeps a recovered omission note when the clipped history row is merged again', () => {
    const sessionKey = 'agent:main:fixture';
    const clipped = { id: 'acp-5', role: 'assistant' as const, source: 'history' as const, sessionKey, text: 'The root cause sits in…(truncated)', recovery: { sourceMessageId: 'acp-5', state: 'available' as const } };
    const recovered = recoveredAssistantContent({ message: { role: 'assistant', content: [{ type: 'text', text: 'The root cause sits in the workspace hook and the shell.' }, failed('notes.docx')] } });
    const applied = messageByApplyingRecovery(clipped, recovered.text, recovered.attachments, recovered.omittedAttachments);
    const [merged] = mergeLatestHistory([clipped], [applied], sessionKey);
    expect(merged).toMatchObject({ text: applied.text, omittedAttachments: [{ label: 'notes.docx', reason: 'unsupported format' }], recovery: { state: 'recovered' } });
  });

  it('keeps an omission-only final when the run\'s lifecycle end arrives afterwards', () => {
    const sessionKey = 'agent:main:fixture'; const runId = 'run-6';
    const final = projectGatewayEvent({ event: 'chat', payload: { sessionKey, runId, state: 'final', message: { role: 'assistant', content: [failed('plot.png')] } } }, sessionKey)!.message;
    const end = projectGatewayEvent({ event: 'agent', payload: { sessionKey, runId, stream: 'lifecycle', data: { phase: 'end', terminalReply: { disposition: 'visible', text: 'MEDIA:/workspace/plot.png' } } } }, sessionKey)!.message;
    let rows = upsertLiveMessage([], final);
    rows = upsertLiveMessage(rows, end);
    expect(rows.find(row => row.role === 'assistant')).toMatchObject({ omittedAttachments: [{ label: 'plot.png', reason: 'unsupported format' }] });
    expect(hasRenderedAssistantFinalForRun(rows, runId)).toBe(true);
  });

  it('bounds a long omission note per reason', () => {
    const many = Array.from({ length: 11 }, (_, index) => ({ label: `file-${index + 1}.ts`, reason: 'unsupported format' }));
    expect(omittedAttachmentNote(many)).toBe('not shown · unsupported format: file-1.ts, file-2.ts, file-3.ts, file-4.ts, file-5.ts, file-6.ts, file-7.ts, file-8.ts and 3 more');
  });
});
