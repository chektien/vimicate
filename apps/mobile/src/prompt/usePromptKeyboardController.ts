import { useState } from 'react';
import { useCommittedHandlers } from '../ui/useCommittedHandlers';
import { promptTouchRequestsSoftwareKeyboard } from './softwareKeyboardPolicy';
import type { Selection } from './vimPromptCore';

export function usePromptKeyboardController(enterAndFocus: (selection?: Selection) => void, leaveInsert: () => void) {
  const [requested, setRequested] = useState(false);
  const [hardwareConnected, setHardwareConnected] = useState(false);
  const activateFromTouch = (selection?: Selection) => {
    setRequested(promptTouchRequestsSoftwareKeyboard(hardwareConnected));
    enterAndFocus(selection);
  };
  const request = () => { setRequested(true); enterAndFocus(); };
  const hide = () => setRequested(false);
  const dismiss = () => { hide(); leaveInsert(); };
  const recordHardware = (connected: boolean) => {
    setHardwareConnected(connected);
    if (connected) hide();
  };
  // Stable identities keep the memoised prompt pane out of unrelated shell commits.
  const handlers = useCommittedHandlers({ activateFromTouch, request, hide, dismiss, recordHardware });
  return { requested, forced: requested && hardwareConnected, hardwareConnected, ...handlers };
}
