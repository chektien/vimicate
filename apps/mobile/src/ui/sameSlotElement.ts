import { isValidElement, type ReactNode } from 'react';

/** Two slot elements render alike when their type, key and every prop are identical. */
export function sameSlotElement(previous: ReactNode, next: ReactNode) {
  if (Object.is(previous, next)) return true;
  if (!isValidElement(previous) || !isValidElement(next) || previous.type !== next.type || previous.key !== next.key) return false;
  const before = previous.props as Record<string, unknown>;
  const after = next.props as Record<string, unknown>;
  const keys = Object.keys(before);
  return keys.length === Object.keys(after).length && keys.every(key => Object.prototype.hasOwnProperty.call(after, key) && Object.is(before[key], after[key]));
}
