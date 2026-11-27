import { gatewayContentText } from '../workspace/historyMessageProjection';
import { answerContent } from '../workspace/reasoningContent';
import { assistantProtocolTextIsSilent } from './assistantProtocolProjection';

export function gatewayFrameHasSilentAssistant(frame: Record<string, unknown>) {
  if (frame.event !== 'chat') return false;
  const payload = record(frame.payload);
  if (String(payload.state ?? '').toLocaleLowerCase() !== 'final') return false;
  const message = record(payload.message);
  return assistantProtocolTextIsSilent(gatewayContentText(answerContent(message, message.content ?? payload.message)));
}

/** A lifecycle receipt or wait result the producer marked silent. It covers the reply text only, so a
 * separately delivered attachment can still be saved. An empty or missing reply says nothing. */
export function endedWithoutReply(receipt: unknown) { return record(record(receipt).terminalReply).disposition === 'silent'; }

export function gatewayFrameEndedWithoutReply(frame: Record<string, unknown>) {
  const payload = record(frame.payload);
  return frame.event === 'agent' && payload.stream === 'lifecycle' && record(payload.data).phase === 'end' && endedWithoutReply(payload.data);
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
