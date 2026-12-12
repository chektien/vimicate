import type { GatewayFrame } from './gatewayEvents';
import { eventActivityLabel, noteStallActivity } from '../diagnostics/stallRecorder';

/** `after` runs once the ordinary dispatch of `frame` has returned, whether it succeeded or failed. */
export function dispatchGatewayEventSafely(
  frame: GatewayFrame,
  publish: (frame: GatewayFrame) => void,
  onFailure: (error: unknown) => void,
  after?: (frame: GatewayFrame) => void,
) {
  noteStallActivity(eventActivityLabel(frame.event));
  try {
    publish(frame);
    return true;
  } catch (error) {
    try { onFailure(error); } catch { /* Preserve the original containment boundary. */ }
    return false;
  } finally {
    try { after?.(frame); } catch { /* A follow-up never breaks frame handling. */ }
  }
}
