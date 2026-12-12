import { useInsertionEffect, useRef, useState } from 'react';

type Handlers = Record<string, (...args: never[]) => unknown>;

/**
 * Stable handler identities for memoised panes. Each call reaches the handler
 * of the latest committed render. The insertion effect publishes it before any
 * layout effect of that commit, and an abandoned render never becomes callable.
 * The handler names are fixed by the first render.
 */
export function useCommittedHandlers<T extends Handlers>(handlers: T): T {
  const committed = useRef(handlers);
  useInsertionEffect(() => { committed.current = handlers; });
  const [stable] = useState(() => Object.fromEntries(Object.keys(handlers).map(name => [name,
    (...args: unknown[]) => (committed.current[name] as (...values: unknown[]) => unknown)(...args)])) as unknown as T);
  return stable;
}
