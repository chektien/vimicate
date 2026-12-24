import { launchGuardedBackgroundTask } from '../async/guardedBackgroundTask';
import { PacedWrites, registerPacedWriter } from './pacedWrites';
import { saveValue } from './workspaceStore';

/** The unread list alone can pass 400 kB, and some thread moves it every few seconds. */
const LIST_INTERVAL_MS = 600_000;
const values = new PacedWrites<() => string>((key, read) => launchGuardedBackgroundTask(() => saveValue(key, read())), LIST_INTERVAL_MS);
registerPacedWriter(values);

/** Saves a large, often changing value. `read` runs at the write, so it always saves the newest value. */
export function saveValuePaced(key: string, read: () => string) { values.later(key, read); }
