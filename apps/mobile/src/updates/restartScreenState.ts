import type { UpdateInfo } from 'expo-updates';

/** Long enough for the clearing commit to reach the screen and for unmount writes to begin. */
const SETTLE_MS = 250;
const listeners = new Set<() => void>();
let restarting = false;
let refused: { downloaded: UpdateInfo | undefined } | null = null;

function show(next: boolean) { restarting = next; listeners.forEach(listener => listener()); }
export const subscribeToRestart = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/**
 * Takes the whole app off the screen before its runtime is replaced. A reload
 * frees the native renderer while the outgoing JavaScript thread can still
 * finish a render, and a render finished then has closed the app (BUG-344).
 * With nothing mounted there is nothing left to render.
 */
export async function clearScreenForRestart() {
  if (!listeners.size) return;
  refused = null; show(true);
  await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
}

/** The reload was refused, so the app comes back, says so and still offers the update. */
export function restoreScreenAfterRestart(downloaded: UpdateInfo | undefined) { if (restarting) { refused = { downloaded }; show(false); } }

/** The refused restart before this mount, if any. Reading it in a render changes nothing. */
export const refusedRestart = () => refused;
export function forgetRefusedRestart(seen: ReturnType<typeof refusedRestart>) { if (refused === seen) refused = null; }

export const isRestarting = () => restarting;
