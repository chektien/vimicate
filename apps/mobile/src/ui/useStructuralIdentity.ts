import { useRef } from 'react';

/**
 * Keeps one identity for consecutive structurally equal plain-data values, so
 * memoised chrome skips a shell commit whose presentation did not change.
 * The retained value is only a cache of an equal value, so a render React
 * abandons cannot make the result wrong.
 */
export function useStructuralIdentity<T>(value: T): T {
  const retained = useRef<{ key: string; value: T } | null>(null);
  const key = JSON.stringify(value) ?? '';
  if (retained.current?.key !== key) retained.current = { key, value };
  return retained.current.value;
}
