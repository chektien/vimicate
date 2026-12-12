import { describe, expect, it } from 'vitest';
import { withHistoryRunCompletions } from '../gateway/historyRunCompletion';
import { projectGatewayEvent } from '../gateway/gatewayEventProjection';
import { gatewayFrameHasSilentAssistant } from '../gateway/gatewaySilentTerminal';
import { recoveredAssistantContent } from '../gateway/messageRecovery';
import { gatewayAttachments, gatewayContentText, messagesFromPayload } from './historyMessageProjection';

// From OpenClaw 2026.11.7 a finished assistant message whose only content is reasoning stays in history. Reasoning
// is not the answer, whichever field carries it, so it never becomes prose, an attachment or a finished turn.
const KINDS = ['thinking', 'reasoning', 'redacted_thinking', 'redactedThinking', 'Reasoning'];
const epoch = 1_800_000_000_000;
const image = '/Users/fixture/plot.png';
const secret = `private reasoning\n![plot](${image})\n${image}\nMEDIA:${image}`;
const row = (id: string, role: string, at: number, content: unknown, rest: Record<string, unknown> = {}) => ({ id, role, timestamp: epoch + at, content, ...rest });
const project = (messages: unknown[]) => messagesFromPayload({ sessionKey: 'agent:main:reasoning', sessionId: '00000000-0000-4000-8000-000000000001', messages });
const prompt = row('prompt', 'user', 0, [{ type: 'text', text: 'question' }]);
const parts = (type: string): Record<string, unknown>[] => [
  { type, text: secret }, { type, thinking: secret, text: secret }, { type, content: secret }, { type, content: [{ type: 'text', text: secret }, { type: 'image', url: image, mimeType: 'image/png' }] },
  { type, summary: [{ type: 'summary_text', text: secret }], text: secret }, { type, text: secret, image: { type: 'image', url: image, mimeType: 'image/png' }, attachments: [{ type: 'image', url: image, mimeType: 'image/png' }] },
  { type, text: secret, url: image, mimeType: 'image/png' },
];

describe.each(KINDS)('%s content', type => {
  it('draws nothing and completes nothing when it stands alone', () => {
    for (const part of parts(type)) {
      const messages = project([prompt, row('only', 'assistant', 5_000, [part], { stopReason: 'stop' })]);
      expect(messages.map(message => message.id)).toEqual(['prompt']);
      expect(withHistoryRunCompletions(messages).map(message => message.role)).toEqual(['user']);
    }
  });

  it('draws nothing as a whole record or a nested message', () => {
    for (const content of [{ type, text: secret }, { message: { type, text: secret } }]) {
      expect(project([prompt, row('only', 'assistant', 5_000, content)]).map(message => message.id)).toEqual(['prompt']);
      expect(gatewayContentText(content)).toBe('');
      expect(gatewayAttachments(content)).toEqual([]);
    }
  });

  it('leaves exactly the answer when it is mixed with prose, before or after it', () => {
    for (const part of parts(type)) for (const content of [[part, { type: 'text', text: 'the answer' }], [{ type: 'text', text: 'the answer' }, part]]) {
      const messages = project([prompt, row('answer', 'assistant', 5_000, content, { stopReason: 'stop' })]);
      expect(messages.map(message => [message.id, message.role, message.text, message.attachments ?? []])).toEqual([['prompt', 'user', 'question', []], ['answer', 'assistant', 'the answer', []]]);
      expect(withHistoryRunCompletions(messages).at(-1)).toMatchObject({ id: 'history-run-answer', text: '✓ done in 5s' });
      expect(gatewayContentText(content)).toBe('the answer');
      expect(gatewayAttachments(content)).toEqual([]);
    }
  });

  it('keeps a tool call mixed with it as a tool row and does not finish the turn', () => {
    const messages = project([prompt, row('call', 'assistant', 5_000, [{ type, text: secret }, { type: 'toolCall', id: 'c1', name: 'Bash', arguments: { command: 'ls' } }], { stopReason: 'toolUse' })]);
    expect(messages.map(message => message.role)).toEqual(['user', 'tool']);
    expect(JSON.stringify(messages)).not.toContain('private reasoning');
    expect(withHistoryRunCompletions(messages).map(message => message.role)).toEqual(['user', 'tool']);
  });

  it('keeps media the answer itself carries', () => {
    const messages = project([prompt, row('answer', 'assistant', 5_000, [{ type, text: secret }, { type: 'text', text: 'see plot' }, { type: 'image', url: 'https://example.test/answer.png', mimeType: 'image/png' }])]);
    expect(messages[1]).toMatchObject({ text: 'see plot' });
    expect(messages[1]!.attachments?.map(attachment => attachment.uri)).toEqual(['https://example.test/answer.png']);
  });

  it('finishes a turn at the answer, not at reasoning that follows it', () => {
    const messages = project([prompt, row('answer', 'assistant', 5_000, [{ type: 'text', text: 'the answer' }], { stopReason: 'stop' }), row('after', 'assistant', 60_000, [{ type, text: secret }], { stopReason: 'stop' })]);
    expect(withHistoryRunCompletions(messages).map(message => message.text)).toEqual(['question', 'the answer', '✓ done in 5s']);
  });
});

// OpenClaw reads an assistant's own top-level text as its reply, whatever its content blocks hold.
describe.each(KINDS)('a separate top-level answer beside %s content', type => {
  const answered = (content: unknown, text: unknown, rest: Record<string, unknown> = {}) =>
    project([prompt, row('answer', 'assistant', 5_000, content, { text, stopReason: 'stop', ...rest })]);

  it('is kept, finishes the turn and draws none of the reasoning', () => {
    for (const part of parts(type)) for (const content of [[part], [part, part], [part, { type: 'text', text: ' ' }], part]) {
      const messages = answered(content, 'the answer');
      expect(messages.map(message => [message.id, message.role, message.text, message.attachments ?? []])).toEqual([['prompt', 'user', 'question', []], ['answer', 'assistant', 'the answer', []]]);
      expect(withHistoryRunCompletions(messages).at(-1)).toMatchObject({ id: 'history-run-answer', text: '✓ done in 5s' });
    }
  });

  it('keeps its own image once', () => {
    const messages = answered(parts(type).slice(0, 1), 'see\n![plot](https://example.test/answer.png)');
    expect(messages[1]!.attachments?.map(attachment => attachment.uri)).toEqual(['https://example.test/answer.png']);
  });

  it('never repeats or replaces an answer, tool call or media the content already holds', () => {
    const part = parts(type)[0]!;
    expect(answered([part, { type: 'text', text: 'the answer' }], 'the answer').map(message => message.text)).toEqual(['question', 'the answer']);
    expect(answered([part, { type: 'text', text: 'the answer' }], 'a different copy').map(message => message.text)).toEqual(['question', 'the answer']);
    expect(answered([part, { type: 'toolCall', id: 'c1', name: 'Bash', arguments: { command: 'ls' } }], 'the answer').map(message => message.role)).toEqual(['user', 'tool']);
    expect(answered([{ type: 'text', text: 'the answer' }], 'a different copy').map(message => message.text)).toEqual(['question', 'the answer']);
  });

  it('needs real text on an assistant record', () => {
    for (const text of [undefined, null, '', '  ', 7, { text: 'the answer' }]) expect(answered(parts(type).slice(0, 1), text).map(message => message.id)).toEqual(['prompt']);
    for (const role of ['user', 'tool']) expect(project([row('other', role, 5_000, parts(type).slice(0, 1), { text: 'the answer' })]).map(message => message.text)).not.toContain('the answer');
  });

  it('is kept by a full-message read, a live frame and the silent-reply check', () => {
    const message = { role: 'assistant', content: parts(type).slice(0, 1), text: 'the answer' };
    expect(recoveredAssistantContent({ message })).toEqual({ text: 'the answer', attachments: [], omittedAttachments: [] });
    const frame = (text: string, state = 'final') => ({ event: 'chat', payload: { sessionKey: 'agent:main:reasoning', runId: 'run', state, message: { ...message, text } } });
    expect(projectGatewayEvent(frame('the answer'), 'agent:main:reasoning')?.message).toMatchObject({ id: 'live-chat-run', role: 'assistant', text: 'the answer' });
    expect(gatewayFrameHasSilentAssistant(frame('NO_REPLY'))).toBe(true);
    expect(gatewayFrameHasSilentAssistant(frame('the answer'))).toBe(false);
  });
});

it('keeps ordinary content with no reasoning kind', () => {
  expect(gatewayContentText([{ type: 'text', text: 'a' }, { text: 'b' }, 'c', { type: 'output_text', text: 'd' }])).toBe('a b c d'); // assistant parts join inline (contentText)
  expect(gatewayContentText([{ type: 'text', text: 'My reasoning and thinking: yes' }])).toBe('My reasoning and thinking: yes');
});
