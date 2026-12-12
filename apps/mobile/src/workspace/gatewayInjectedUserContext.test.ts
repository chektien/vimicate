import { describe, expect, it } from 'vitest';
import { messagesFromPayload } from './historyMessageProjection';

// Contract for model-facing context the Gateway adds to a Claude CLI turn.
// OpenClaw 2026.11.11 builds the resume notice in
// dist/context-engine-turn-Dv7DcYmK.mjs:12 (`sessionGapContext`) and prepends
// it to the CLI prompt only, in dist/prompt-context-BZd-Gt5_.mjs:26
// (`renderPrompt` prepend, with `prependContext` collected at line 24). The Gateway's own user row keeps the raw
// prompt (dist/prepare.runtime-Dl0aC1n5.mjs:53). Claude's copy of the turn
// does carry the notice, and the history import strips it before matching that
// copy to the Gateway row (dist/config/sessions/transcript-cli-session-history-
// DvxZX7vG.mjs:13-14 and 17, `pe`, `drift_text`, `mergeCliHistoryRow`). A
// matched copy only lends its `importedFrom` metadata to the Gateway row.
//
// The app renders authored user text verbatim apart from its own Vimicate
// envelope and cron trigger. Removing Gateway-injected context stays with the
// Gateway. host/openclaw/claude-cli-injected-context.test.mjs is the opt-in
// live guard that fails if a stored or imported user row ever carries it.
// Field shapes copied from a live 2026.11.11 chat.history page, text synthetic.
const sessionKey = 'agent:main:fixture:injected-context';
const sessionId = '00000000-0000-4000-8000-000000000333';
const cliSessionId = '00000000-0000-4000-8000-000000000334';
const AUTHORED = 'Synthetic authored prompt';
const RESUME_NOTICE = '[OpenClaw: 2 messages occurred outside this Claude session from 2026-11-21T01:00:00.000Z to 2026-11-21T01:01:00.000Z, using "openclaw/gateway-injected". Their contents are not included here. Before answering a question that may depend on these messages, call mcp__openclaw__sessions_history({"sessionKey":"agent:main:fixture:injected-context","limit":100}) to read them; page older messages with offset if needed.]';

function userRow(text: string, id = 'u1') {
  return { role: 'user', content: [{ type: 'text', text }], timestamp: 1796400000000,
    __openclaw: { id, importedFrom: 'claude-cli', cliSessionId, externalId: id } };
}
function displayed(text: string) {
  return messagesFromPayload({ sessionKey, sessionId, messages: [userRow(text)] }).filter(row => row.role === 'user').map(row => row.text);
}

describe('Gateway-injected Claude CLI context in user rows', () => {
  it('shows the authored text of a user row the Gateway merged with its Claude CLI copy', () => {
    expect(displayed(AUTHORED)).toEqual([AUTHORED]);
  });

  it.each([
    ['resume notice', `${RESUME_NOTICE}\n\n${AUTHORED}`],
    ['runtime context', `OpenClaw runtime context:\n## Temporal Context\nCurrent date: 2026-11-21\nEnd OpenClaw runtime context.\n\n${AUTHORED}`],
    ['internal context', `<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>\nSynthetic internal block\n<<<END_OPENCLAW_INTERNAL_CONTEXT>>>\n\n${AUTHORED}`],
    ['hook context', `UserPromptSubmit hook additional context: Runtime: agent=main\n\n${AUTHORED}`],
  ])('renders a %s verbatim because the Gateway owns removing it', (_name, text) => {
    expect(displayed(text)).toEqual([text]);
  });
});
