import type { GatewayFrame } from './gatewayEvents';
import { eventActivityLabel, noteStallActivity } from '../diagnostics/stallRecorder';

export function dispatchGatewayEventSafely(
  frame: GatewayFrame,
  publish: (frame: GatewayFrame) => void,
  onFailure: (error: unknown) => void,
) {
  noteStallActivity(eventActivityLabel(frame.event));
  try {
    publish(frame);
    return true;
  } catch (error) {
    try { onFailure(error); } catch { /* Preserve the original containment boundary. */ }
    return false;
  }
}
