/** User-facing connection notices; permission names stay out of the transcript banner. */
export const questionScopeNotice = {
  loadFailed: 'Question cards could not be loaded. Reconnect to try again. Normal chat still works.',
  required: 'Question cards need approval for this device in OpenClaw. Normal chat still works.',
  pending: 'Question cards are waiting for device approval in OpenClaw. Normal chat still works.',
  rejected: 'Question cards were not approved for this device. Approve access in OpenClaw, then reconnect. Normal chat still works.',
  approvedAfterCall: 'Question cards were approved. They turn on the next time Vimicate reconnects. Normal chat still works.',
  unavailable: 'Question cards are unavailable. Check this device’s access in OpenClaw, then reconnect. Normal chat still works.',
};
