/** One Claude CLI turn as the CLI writes it to `<id>.jsonl`: a user line and an assistant line. The seed and the proof check share it. */
export function cliTurn(cliSessionId, n, parentUuid) {
  const at = new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(), user = `cli-user-${n}`;
  return [{ type: 'user', uuid: user, ...(parentUuid ? { parentUuid } : {}), sessionId: cliSessionId, timestamp: at, isSidechain: false, message: { role: 'user', content: `cli prompt ${n}` } },
    { type: 'assistant', uuid: `cli answer ${n}`, parentUuid: user, sessionId: cliSessionId, timestamp: at, isSidechain: false,
      message: { role: 'assistant', model: 'claude-fixture', content: [{ type: 'text', text: `cli answer ${n}` }], stop_reason: 'end_turn' } }]
    .map(line => `${JSON.stringify(line)}\n`).join('');
}
