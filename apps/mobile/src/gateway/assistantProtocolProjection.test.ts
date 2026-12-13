import { describe, expect, it } from 'vitest';
import { projectAssistantProtocolContent } from './assistantProtocolProjection';

const image = { id: 'image', filename: 'proof.png', mimeType: 'image/png', uri: 'https://example.test/proof.png' };

describe('assistant protocol projection', () => {
  it.each(['NO_REPLY', 'HEARTBEAT_OK'])('hides exact terminal sentinel %s', (value) => {
    expect(projectAssistantProtocolContent(value, [], true)).toEqual({ text: '', attachments: [], deferred: false });
  });

  it.each(['N', 'NO', 'NO_', 'HEART', 'HEARTBEAT_'])('defers ambiguous cumulative prefix %s', (value) => {
    expect(projectAssistantProtocolContent(value, [], false)).toEqual({ text: '', attachments: [], deferred: true });
  });

  it.each(['NO', 'NO problem', 'NO_REPLY is a protocol token', 'HEARTBEAT_OK means healthy'])('preserves authored terminal text %s', (value) => {
    expect(projectAssistantProtocolContent(value, [], true).text).toBe(value);
  });

  it.each([
    ['Draft needs one more layout pass.\nNO_REPLY', 'Draft needs one more layout pass.'],
    ['Checked.\n\nHEARTBEAT_OK\n', 'Checked.'],
    ['Sent.\nNO_REPLY\nNO_REPLY', 'Sent.'],
    ['Done.\r\nno_reply', 'Done.'],
    ['Line one.\r\nLine two.\r\nNO_REPLY', 'Line one.\r\nLine two.'],
    ['Done.\n**NO_REPLY**', 'Done.'],
    ['```ts\nconst x = 1;\n```\nNO_REPLY', '```ts\nconst x = 1;\n```'],
    ['~~~\ncode\n~~~\nNO_REPLY', '~~~\ncode\n~~~'],
  ])('strips sentinel lines appended to terminal text %j', (value, expected) => {
    expect(projectAssistantProtocolContent(value, [], true)).toEqual({ text: expected, attachments: [], deferred: false, controlSilenced: true });
  });

  it.each(['NO_REPLY\nNO_REPLY', 'no_reply', '**NO_REPLY**', 'NO_REPLY NO_REPLY', '\n  NO_REPLY\r\n'])('treats sentinel-only text %j as silent', (value) => {
    expect(projectAssistantProtocolContent(value, [], true).text).toBe('');
  });

  it.each([
    'Reply with `NO_REPLY`',
    'The token is NO_REPLY.',
    'The literal word is NO_REPLY',
    'Done. NO_REPLY',
    'Say "HEARTBEAT_OK"',
    'Answer:\nNO',
    'Example:\n\n    NO_REPLY',
    'Example:\n```\nNO_REPLY',
    '    NO_REPLY',
    '\n    NO_REPLY',
    '~~~\n```\nNO_REPLY',
    '````\n```\nNO_REPLY',
    'NO_REPLY\n\n    NO_REPLY',
    'NO_REPLY\r\n\r\n    NO_REPLY',
    '\tNO_REPLY',
    ' \tNO_REPLY',
    '```bad`info\n```\nNO_REPLY',
  ])('preserves an authored sentinel mention %j', (value) => {
    expect(projectAssistantProtocolContent(value, [], true)).toEqual({ text: value, attachments: [], deferred: false });
  });

  it.each([
    ['Fix needed.\nNO_RE', 'Fix needed.'],
    ['Fix needed.\nNO_REPLY', 'Fix needed.'],
    ['Checked.\nheart', 'Checked.'],
  ])('holds a trailing sentinel line while streaming %j', (value, expected) => {
    expect(projectAssistantProtocolContent(value, [], false).text).toBe(expected);
  });

  it.each(['Checked. HEARTBEAT', 'Example:\n```\nNO_RE', 'List:\nnot yet', ' \tNO', '    NO_RE'])('streams authored text %j unchanged', (value) => {
    expect(projectAssistantProtocolContent(value, [], false).text).toBe(value);
  });

  it('preserves media while hiding sentinel text', () => {
    expect(projectAssistantProtocolContent('NO_REPLY', [image], true)).toEqual({ text: '', attachments: [image], deferred: false });
  });

  it.each(['working', 'wrapping up', 'waiting for response'])('suppresses generic streaming status %s but keeps terminal prose', (value) => {
    expect(projectAssistantProtocolContent(value, [], false).deferred).toBe(true);
    expect(projectAssistantProtocolContent(value, [], true).text).toBe(value);
  });

  it('suppresses a bare delivery identifier without hiding a prose delivery answer', () => {
    expect(projectAssistantProtocolContent('1000000000000000001', [], true).text).toBe('');
    expect(projectAssistantProtocolContent('Posted to #example. Message id: 1000000000000000002.', [], true).text).toContain('Posted to #example');
  });
});
