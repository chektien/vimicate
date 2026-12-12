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

  it('never infers voice from other provenance', () => {
    const rows = messagesFromPayload({ messages: [{ ...user, provenance: { kind: 'realtime_voice', sourceChannel: 'chat' } }, { ...assistant, provenance: { kind: 'inter_session' } }] });
    expect(rows.every(row => row.voiceSpoken === undefined)).toBe(true);
  });
});
