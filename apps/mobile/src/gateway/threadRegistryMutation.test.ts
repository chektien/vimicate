import { describe, expect, it } from 'vitest';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { activeThreadEntry, assertThreadRegistryUpdate, createdGatewaySession, removedThreadEntries, rootProjectForSelection, threadBootstrapMessage } from './threadRegistryMutation';

const root: WorkspaceProject = { id: 'notes', sessionKey: 'agent:main:direct:vimicate-ios:project:notes', name: 'notes', path: '~/projects/example-notes', branch: '—', starred: false, threadCount: 2, state: 'idle', kind: 'project', rootSessionKey: 'agent:main:direct:vimicate-ios:project:notes' };
const child: WorkspaceProject = { id: 'example-thread', sessionKey: 'agent:main:dashboard:example-thread', name: 'example thread', path: root.path, branch: '—', starred: false, threadCount: 0, state: 'idle', kind: 'thread', rootSessionKey: root.sessionKey, parentSessionKey: root.sessionKey };
const registry = { threads: { json: JSON.stringify({ threads: [{ threadID: child.sessionKey, parentProjectID: 'notes', label: child.name, order: 7, state: 'active', currentBinding: { backend: 'openclaw', stableSessionKey: child.sessionKey, parentSessionKey: root.sessionKey, state: 'current' }, bindings: [] }] }) } };

describe('typed thread lifecycle wire policy', () => {
  it('parses nested or top-level session creation responses and rejects missing keys', () => {
    expect(createdGatewaySession({ entry: { key: 'child' }, runId: 'run-1' })).toEqual({ sessionKey: 'child', runId: 'run-1', runStarted: true });
    expect(() => createdGatewaySession({ id: 'concrete-only' })).toThrow(/session key/);
  });

  it('derives the parent from either a root or selected child and builds independent bootstrap context', () => {
    expect(rootProjectForSelection([root, child], child.sessionKey)).toEqual(root);
    expect(threadBootstrapMessage('review', root)).toContain('Use ~/projects/example-notes as the working project');
    expect(threadBootstrapMessage('review', root)).toContain('AGENTS.md');
  });

  it('names the machine in the bootstrap message only when the root is on another machine', () => {
    expect(threadBootstrapMessage('review', root)).toBe(['Open a Vimicate project thread named "review" for project "notes".', 'Use ~/projects/example-notes as the working project.',
      'Before project work, read and follow the nearest AGENTS.md under ~/projects/example-notes.', 'Keep this thread scoped to that project and confirm readiness with exactly: thread ready'].join('\n'));
    expect(threadBootstrapMessage('review', { ...root, workspaceHost: 'work-mac' })).toBe(['Open a Vimicate project thread named "review" for project "notes".', 'Use ~/projects/example-notes on work-mac as the working project.',
      'Machine: this workspace is on work-mac, not the Gateway machine. A missing local path does not mean it is absent. Work with it there (for example over SSH), including the AGENTS.md read below.',
      'Before project work, read and follow the nearest AGENTS.md under ~/projects/example-notes.', 'Keep this thread scoped to that project and confirm readiness with exactly: thread ready'].join('\n'));
  });

  it('creates a current binding after the existing maximum registry order', () => {
    const entry = activeThreadEntry({ sessionKey: 'new-child', sessionId: 'sid', runStarted: false }, root, 'review', registry, 123);
    expect(entry).toMatchObject({ threadID: 'new-child', parentProjectID: 'notes', label: 'review', order: 8, state: 'active', currentBinding: { stableSessionKey: 'new-child', sessionID: 'sid', parentSessionKey: root.sessionKey } });
  });

  it('marks the selected thread and descendants removed without touching its root', () => {
    const grandchild: WorkspaceProject = { ...child, id: 'deep', sessionKey: 'deep', parentSessionKey: child.sessionKey };
    const removed = removedThreadEntries(registry, [root, child, grandchild], child.sessionKey, 456);
    expect(removed.map((entry) => entry.threadID)).toEqual([child.sessionKey, 'deep']);
    expect(removed.every((entry) => entry.state === 'removed' && entry.removedAtSeconds === 456)).toBe(true);
    expect(removedThreadEntries(registry, [root, child], root.sessionKey, 456)).toEqual([]);
  });

  it.each([
    { bindings: [] },
    { bindings: [{ backend: 'openclaw', stableSessionKey: 'retired-key', state: 'superseded' }] },
  ])(
    'retains the durable removal identity when only currentBinding names the selected session: $bindings', ({ bindings }) => {
      const existing = {
        threadID: 'durable-child', parentProjectID: 'notes', label: child.name,
        order: 7, state: 'active', firstSeenAtSeconds: 10,
        currentBinding: { backend: 'openclaw', stableSessionKey: child.sessionKey, parentSessionKey: root.sessionKey, state: 'current' },
        bindings,
      };
      const payload = { threads: { json: JSON.stringify({ threads: [existing] }) } };
      const result = removedThreadEntries(payload, [root, { ...child, id: existing.threadID }], child.sessionKey, 456);
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        threadID: existing.threadID, parentProjectID: 'notes', label: child.name,
        order: 7, firstSeenAtSeconds: 10, state: 'removed', removedAtSeconds: 456,
        currentBinding: existing.currentBinding,
      });
      expect(result[0]?.bindings).toEqual(bindings.length ? bindings : [existing.currentBinding]);
    },
  );

  it('closes the row that currently owns the session, past removed rows and history that list it', () => {
    const owner = { threadID: child.sessionKey, parentProjectID: 'notes', label: child.name, order: 7, state: 'active',
      currentBinding: { backend: 'openclaw', stableSessionKey: child.sessionKey, state: 'current' }, bindings: [] };
    const history = { threadID: 'old-thread', parentProjectID: 'notes', label: 'earlier', order: 1, state: 'removed', removedAtSeconds: 10,
      currentBinding: { backend: 'openclaw', stableSessionKey: 'old-key', state: 'current' },
      bindings: [{ backend: 'openclaw', stableSessionKey: child.sessionKey, state: 'superseded' }] };
    const removedOwner = { ...owner, label: 'earlier owner', order: 2, state: 'removed', removedAtSeconds: 20 };
    const lister = { ...history, threadID: 'listing-thread', state: 'active', removedAtSeconds: undefined };
    for (const rows of [[history, owner], [removedOwner, owner], [lister, removedOwner, owner]]) {
      const payload = { threads: { json: JSON.stringify({ threads: rows }) } };
      const [removed] = removedThreadEntries(payload, [root, child], child.sessionKey, 456);
      expect(removed).toMatchObject({ threadID: child.sessionKey, label: child.name, order: 7, state: 'removed', removedAtSeconds: 456 });
    }
    // With no active owner, a removed owner comes before a row that only lists the session.
    const fallback = removedThreadEntries({ threads: { json: JSON.stringify({ threads: [lister, removedOwner] }) } }, [root, child], child.sessionKey, 456);
    expect(fallback[0]).toMatchObject({ threadID: child.sessionKey, label: 'earlier owner' });
  });

  it('closes every active row that owns the session, the row on screen first, so none is left active and hidden', () => {
    const binding = { backend: 'openclaw', stableSessionKey: child.sessionKey, state: 'current' };
    const copy = { threadID: 'durable-copy', parentProjectID: 'notes', label: 'copy', order: 3, state: 'active', explicitlyCreatedAtSeconds: 900, currentBinding: binding, bindings: [] };
    const older = { threadID: child.sessionKey, parentProjectID: 'notes', label: 'older', order: 4, state: 'active', explicitlyCreatedAtSeconds: 200, currentBinding: binding, bindings: [] };
    const newer = { ...older, label: 'newer', order: 5, explicitlyCreatedAtSeconds: 300 };
    const elsewhere = { ...older, threadID: 'other-thread', label: 'unrelated', order: 6, currentBinding: { ...binding, stableSessionKey: 'other-key' } };
    const removed = removedThreadEntries({ threads: { json: JSON.stringify({ threads: [copy, older, newer, elsewhere] }) } }, [root, child], child.sessionKey, 456);
    // The projection shows the row named after its session with the newest explicit creation.
    expect(removed.map((entry) => entry.label)).toEqual(['newer', 'older', 'copy']);
    expect(removed.every((entry) => entry.state === 'removed' && entry.removedAtSeconds === 456 && entry.currentBinding?.stableSessionKey === child.sessionKey)).toBe(true);
  });

  it('accepts only the complete host-current atomic response contract', () => {
    const json = '{"threads":[]}';
    expect(assertThreadRegistryUpdate({ schemaVersion: 2, contract: 'host-current-v1', outcome: 'updated', threads: { json, exists: true, byteCount: new TextEncoder().encode(json).length } })).toBeTruthy();
    expect(() => assertThreadRegistryUpdate({ outcome: 'updated' })).toThrow(/atomic/);
  });

  it('validates the exact newline-terminated UTF-8 bytes emitted by the host', () => {
    const json = JSON.stringify({ threads: [{ label: 'review — 图片' }] }, null, 2) + '\n';
    const payload = { schemaVersion: 2, contract: 'host-current-v1', outcome: 'updated',
      threads: { json, exists: true, byteCount: new TextEncoder().encode(json).length } };
    expect(assertThreadRegistryUpdate(payload)).toBe(payload);
    expect(() => assertThreadRegistryUpdate({ ...payload,
      threads: { ...payload.threads, byteCount: payload.threads.byteCount - 1 },
    })).toThrow(/atomic/);
    expect(() => assertThreadRegistryUpdate({ ...payload,
      threads: { ...payload.threads, json: json.trim() },
    })).toThrow(/atomic/);
  });
});
