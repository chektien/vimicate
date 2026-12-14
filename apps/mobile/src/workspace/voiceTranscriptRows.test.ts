import { describe, expect, it } from 'vitest';
import { messagesFromPayload } from './historyMessageProjection';

// The exact rows OpenClaw 2026.11.7 persists for Live Voice speech
// (`buildPersistedVoiceMessage`); the app never writes them itself.
const provenance = { kind: 'realtime_voice', sourceChannel: 'talk' };
const user = { role: 'user', content: [{ type: 'text', text: 'What is the date today?' }], timestamp: 1_795_000_000_000, provenance,
  __openclaw: { id: 'voice-user-1', seq: 11 } };
const assistant = { role: 'assistant', content: [{ type: 'text', text: 'Let me check that in the thread.' }], api: 'realtime', provider: 'openai',
  model: 'realtime-voice', stopReason: 'stop', timestamp: 1_795_000_001_000, provenance, __openclaw: { id: 'voice-assistant-1', seq: 12 } };
const typed = { role: 'user', content: [{ type: 'text', text: 'typed prompt' }], timestamp: 1_795_000_002_000, __openclaw: { id: 'typed-1', seq: 13 } };

describe('Live Voice transcript rows', () => {
  it('render as ordinary user and assistant rows attributed to Live Voice', () => {
    const rows = messagesFromPayload({ messages: [user, assistant, typed] });
    const byText = (text: string) => rows.find(row => row.text === text);
    expect(byText('What is the date today?')).toMatchObject({ role: 'user', voiceSpoken: true });
    expect(byText('Let me check that in the thread.')).toMatchObject({ role: 'assistant', voiceSpoken: true });
    expect(byText('typed prompt')?.voiceSpoken).toBeUndefined();
  });

  // OpenClaw 2026.12.10 marks the voice model's own speech in a native
  // provider-owned call (`buildPersistedVoiceMessage`, `providerOwned`). The
  // backing agent's answer is a separate, unmarked reply.
  it('reads the provider-owned presentation marker on assistant speech only', () => {
    const marked = { ...assistant, __openclaw: { ...assistant.__openclaw, voiceTranscript: 'provider-owned' } };
    const answer = { role: 'assistant', content: [{ type: 'text', text: 'The backing answer.' }], api: 'cli', provider: 'claude-cli', stopReason: 'stop',
      timestamp: 1_795_000_001_500, __openclaw: { id: 'answer-1', seq: 14, runId: 'talk-realtime-relay-consult-1' } };
    const rows = messagesFromPayload({ messages: [user, marked, answer] });
    const byText = (text: string) => rows.find(row => row.text === text);
    expect(byText('Let me check that in the thread.')).toMatchObject({ role: 'assistant', voiceSpoken: true, voiceTranscript: true });
    expect(byText('What is the date today?')?.voiceTranscript).toBeUndefined();
    expect(byText('The backing answer.')).toMatchObject({ role: 'assistant' });
    expect(byText('The backing answer.')?.voiceTranscript).toBeUndefined();
    expect(byText('The backing answer.')?.voiceSpoken).toBeUndefined();
  });

  it('keeps older and chat-backed speech unmarked, and refuses the marker on other roles or values', () => {
    const spokenUser = { ...user, __openclaw: { ...user.__openclaw, voiceTranscript: 'provider-owned' } };
    const other = { ...assistant, __openclaw: { ...assistant.__openclaw, voiceTranscript: 'chat-backed' } };
    const rows = messagesFromPayload({ messages: [spokenUser, assistant, other] });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(row => row.voiceTranscript === undefined)).toBe(true);
  });

  it('never infers voice from other provenance', () => {
    const rows = messagesFromPayload({ messages: [{ ...user, provenance: { kind: 'realtime_voice', sourceChannel: 'chat' } }, { ...assistant, provenance: { kind: 'inter_session' } }] });
    expect(rows.every(row => row.voiceSpoken === undefined)).toBe(true);
  });

  // One wire message can publish several rows, and a row can be reclassified. Only the
  // row that is the speech itself carries the voice facts, as the cache restores them.
  it('keeps voice attribution off tool rows derived from a spoken message', () => {
    const marked = { ...assistant, content: [...assistant.content, { type: 'toolCall', id: 'call-1', name: 'read', arguments: { path: 'notes.md' } }],
      __openclaw: { ...assistant.__openclaw, voiceTranscript: 'provider-owned' } };
    const rows = messagesFromPayload({ messages: [marked] });
    expect(rows.map(row => row.role)).toEqual(['assistant', 'tool']);
    expect(rows[0]).toMatchObject({ voiceSpoken: true, voiceTranscript: true });
    expect(rows[1]!.voiceSpoken).toBeUndefined();
    expect(rows[1]!.voiceTranscript).toBeUndefined();
  });
});
