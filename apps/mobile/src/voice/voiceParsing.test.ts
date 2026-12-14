import { describe, expect, it } from 'vitest';
import { parseTalkEvent } from './talkEvents';
import { parseTalkRelaySession, talkCloseParams, talkRelayIdentity } from './talkTransport';
import { parseVoiceRouteRead, voiceStartDecision } from './voiceRoute';
import { parseVoiceCommand } from './voiceCommand';
import { appendCaption, emptyCaption } from './voiceCaption';
import { runWorkspacePresentationCommand, type WorkspacePresentationCommandContext } from '../app/workspacePresentationCommands';

const KEY = 'agent:main:direct:app:project:example';

describe('talk.event validation', () => {
  it('scopes every event to its relay and reads the canonical turn id', () => {
    expect(parseTalkEvent({ relaySessionId: 'r1', type: 'audio', audioBase64: 'AAAA', talkEvent: { type: 'output.audio.delta', turnId: 't1' } }))
      .toEqual({ relaySessionId: 'r1', event: { type: 'audio', turnId: 't1', audioBase64: 'AAAA' } });
    expect(parseTalkEvent({ relaySessionId: 'r1', type: 'clear', talkEvent: { type: 'turn.cancelled', turnId: 't1' } })?.event)
      .toEqual({ type: 'clear', turnId: 't1', cancelled: true });
    expect(parseTalkEvent({ relaySessionId: 'r1', type: 'transcript', role: 'user', text: 'hi', final: true })?.event)
      .toEqual({ type: 'transcript', role: 'user', text: 'hi', final: true, turnId: null });
    expect(parseTalkEvent({ relaySessionId: 'r1', type: 'transcript', role: 'user', text: 'hi', final: true, talkEvent: { type: 'transcript.done', turnId: 't2' } })?.event)
      .toMatchObject({ turnId: 't2' });
    expect(parseTalkEvent({ relaySessionId: 'r1', type: 'error' })?.event).toEqual({ type: 'error', message: 'Live Voice failed.' });
  });

  it('reads a tool call with its turn, and no relay tool result or cancellation (GPT-Live consults never send them)', () => {
    expect(parseTalkEvent({ relaySessionId: 'r1', type: 'toolCall', itemId: 'i1', callId: 'c1', name: 'openclaw_agent_control', args: {}, talkEvent: { type: 'tool.call', turnId: 't1' } })?.event)
      .toEqual({ type: 'toolCall', name: 'openclaw_agent_control', turnId: 't1' });
    expect(parseTalkEvent({ relaySessionId: 'r1', type: 'toolResult', callId: 'c1', talkEvent: { type: 'tool.result', final: true } })).toBeNull();
    expect(parseTalkEvent({ relaySessionId: 'r1', type: 'toolCallCancelled', callId: 'c1' })).toBeNull();
  });

  it('rejects unscoped, unknown and malformed events', () => {
    for (const payload of [null, [], { type: 'ready' }, { relaySessionId: '', type: 'ready' }, { relaySessionId: 'r1', type: 'unknown' },
      { relaySessionId: 'r1', type: 'audio', audioBase64: 'AAA' }, { relaySessionId: 'r1', type: 'audio', audioBase64: 'A'.repeat(700_004) },
      { relaySessionId: 'r1', type: 'transcript', role: 'system', text: 'x' }, { relaySessionId: 'r1', type: 'mark' }]) {
      expect(parseTalkEvent(payload)).toBeNull();
    }
    expect((parseTalkEvent({ relaySessionId: 'r1', type: 'transcript', role: 'assistant', text: 'x'.repeat(9_000) })?.event as { text: string }).text).toHaveLength(4_000);
  });
});

describe('relay contract', () => {
  it('accepts only a 24 kHz PCM16 relay', () => {
    const audio = { inputEncoding: 'pcm16', inputSampleRateHz: 24000, outputEncoding: 'pcm16', outputSampleRateHz: 24000 };
    expect(parseTalkRelaySession({ relaySessionId: 'r1', audio, model: 'gpt-live-1-codex' })).toEqual({ relaySessionId: 'r1', model: 'gpt-live-1-codex' });
    expect(() => parseTalkRelaySession({ relaySessionId: 'r1', audio: { ...audio, outputSampleRateHz: 16000 } })).toThrow(/audio format/u);
    expect(() => parseTalkRelaySession({ audio })).toThrow(/voice relay/u);
    expect(talkRelayIdentity({ relaySessionId: 'r1', audio: {} })).toBe('r1');
    expect(talkRelayIdentity({ relaySessionId: '' })).toBeNull();
  });

  it('sends the detach disposition only when the Gateway advertises it', () => {
    expect(talkCloseParams('r1', true)).toEqual({ sessionId: 'r1', disposition: 'detach' });
    expect(talkCloseParams('r1', false)).toEqual({ sessionId: 'r1' });
  });
});

describe('route read and start decision', () => {
  const read = (patch: Record<string, unknown> = {}) => parseVoiceRouteRead({ sessionKey: KEY, found: true, sessionId: 's1', contract: 'talk-consult-route-v2',
    provider: 'opencode', model: 'glm-5.3', runtime: 'openclaw', delegation: { available: true }, enforcement: { active: true }, ...patch }, KEY);

  it('starts only when enforcement is active for the exact generation', () => {
    expect(voiceStartDecision(read(), 's1')).toEqual({ allowed: true, delegates: true, workLine: 'Work runs on glm-5.3 · opencode (openclaw).' });
    expect(voiceStartDecision(read(), 's0')).toEqual({ allowed: false, message: 'This thread just changed. Try Live Voice again.' });
    expect(voiceStartDecision(read({ enforcement: { active: false, reason: 'hook-not-registered' } }))).toEqual({ allowed: false,
      message: "This Gateway can't keep voice work on the thread's model yet: the Vimicate plugin's route hook isn't registered." });
    expect(voiceStartDecision(read({ enforcement: { active: false, reason: 'surprise' } }))).toMatchObject({ allowed: false, message: expect.stringMatching(/reported no reason/u) });
    expect(voiceStartDecision(read({ enforcement: {} }))).toMatchObject({ allowed: false });
  });

  it('refuses the call with the thread reason a stock OpenClaw route reports as inactive enforcement', () => {
    expect(voiceStartDecision(read({ enforcement: { active: true, reason: 'stock-session-route' } }), 's1')).toMatchObject({ allowed: true, delegates: true });
    const acp = read({ provider: 'anthropic', model: 'claude-opus-5-5', runtime: 'claude-cli',
      delegation: { available: false, reason: 'acp-session' }, enforcement: { active: false, reason: 'acp-session' } });
    expect(acp.kind === 'found' && [acp.delegation, acp.enforcement]).toEqual([{ available: false, reason: 'acp-session' }, { active: false, reason: 'acp-session' }]);
    expect(voiceStartDecision(acp, 's1')).toEqual({ allowed: false,
      message: "Live Voice can't start in this thread because it runs on an external ACP agent, which Live Voice does not hand work to. Type requests in the thread instead." });
    expect(voiceStartDecision(read({ delegation: { available: false, reason: 'unresolved' }, enforcement: { active: false, reason: 'unresolved' } }))).toEqual({ allowed: false,
      message: "This Gateway can't keep voice work on the thread's model yet: the Vimicate plugin couldn't confirm this thread's model." });
    expect(voiceStartDecision(read({ enforcement: { active: false, reason: 'model-selection-locked' } }))).toMatchObject({ allowed: false, message: expect.stringMatching(/model selection is locked/u) });
    // A core route that refuses the ACP consult itself keeps a talk-only call.
    expect(voiceStartDecision(read({ delegation: { available: false, reason: 'acp-session' } }))).toEqual({ allowed: true, delegates: false,
      workLine: "Requests won't run: this thread runs on an external ACP agent. Talk only." });
  });

  it('treats malformed, foreign or pre-v2 reads as unsupported, never as permission', () => {
    for (const payload of [null, { sessionKey: 'agent:main:other', found: true }, { sessionKey: KEY, found: true, sessionId: 's1', contract: 'talk-consult-route-v1', enforcement: { active: true } },
      { sessionKey: KEY, found: true, contract: 'talk-consult-route-v2', enforcement: { active: true } }]) {
      expect(parseVoiceRouteRead(payload, KEY)).toEqual({ kind: 'unsupported' });
    }
    expect(parseVoiceRouteRead({ sessionKey: KEY, found: false }, KEY)).toEqual({ kind: 'missing' });
  });

  it('never claims delegation without a complete route', () => {
    const partial = read({ runtime: undefined });
    expect(partial.kind === 'found' && partial.delegation).toEqual({ available: false, reason: 'unresolved' });
    expect(voiceStartDecision(partial)).toMatchObject({ allowed: true, delegates: false });
  });
});

describe(':voice', () => {
  it('parses start, end and bad arguments', () => {
    expect(parseVoiceCommand(':voice')).toEqual({ kind: 'start' });
    expect(parseVoiceCommand(':VOICE end')).toEqual({ kind: 'end' });
    expect(parseVoiceCommand(':voice later now')).toEqual({ kind: 'usage' });
    expect(parseVoiceCommand(':voices')).toBeNull();
  });

  it('is a local shell command and never reaches the Gateway', () => {
    const seen: string[] = [];
    const context: WorkspacePresentationCommandContext = { applyTranscriptCommand: () => null, setStatus: () => undefined, openUpdateNotes: () => '',
      openProjectFiles: () => undefined, reloadProjects: () => undefined, showShortcuts: () => undefined, applyThreadSortCommand: () => '',
      runVoiceCommand: input => { seen.push(input); return true; } };
    expect(runWorkspacePresentationCommand(':voice end', context)).toBe(true);
    expect(seen).toEqual([':voice end']);
    const { runVoiceCommand: _unused, ...withoutVoice } = context;
    expect(runWorkspacePresentationCommand(':voice', withoutVoice)).toBe(false);
  });
});

describe('captions', () => {
  it('appends deltas, replaces on final and starts a new utterance after a final', () => {
    let caption = appendCaption(emptyCaption, 'Hel', false);
    caption = appendCaption(caption, 'lo', false);
    expect(caption).toEqual({ text: 'Hello', final: false });
    caption = appendCaption(caption, 'Hello.', true);
    expect(caption).toEqual({ text: 'Hello.', final: true });
    expect(appendCaption(caption, 'Next', false)).toEqual({ text: 'Next', final: false });
    expect(appendCaption(caption, '  ', true).text).toBe('Hello.');
    expect(appendCaption(emptyCaption, 'x'.repeat(700), false).text).toHaveLength(601);
  });
});
