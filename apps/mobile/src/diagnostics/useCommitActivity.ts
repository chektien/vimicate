import { useLayoutEffect } from 'react';
import { noteStallActivity } from './stallRecorder';

/** Labels each commit of one pane for the stall recorder. */
export function useCommitActivity(label: `commit ${string}`) {
  useLayoutEffect(() => { noteStallActivity(label); });
}
