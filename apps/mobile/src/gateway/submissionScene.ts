import type { MutableRefObject } from 'react';
import { gatewayRequestWasRefused } from './gatewayRequestDelivery';
import type { HistoryPublicationAuthority } from './historyPublicationAuthority';

/** Preserve definite non-delivery across scene suspension. Uncertain results
 * remain owned by reconciliation, never by an automatic resend. */
export function submissionScene(ownsScene: () => boolean) {
  const sceneRetired = {};
  const awaitOwned = async <T,>(operation: Promise<T>) => {
    try {
      const result = await operation;
      if (!ownsScene()) throw sceneRetired;
      return result;
    } catch (error) {
      if (gatewayRequestWasRefused(error)) throw error;
      if (!ownsScene()) throw sceneRetired;
      throw error;
    }
  };
  return { sceneRetired, awaitOwned };
}

/** Admits a submission only while its scene is active and pins it to that scene's revision. */
export function openSubmissionScene(authority: MutableRefObject<HistoryPublicationAuthority>) {
  if (!authority.current.isActive) return null;
  const revision = authority.current.capture();
  const ownsScene = () => authority.current.owns(revision);
  return { ownsScene, ...submissionScene(ownsScene) };
}
