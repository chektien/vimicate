// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { useGatewaySubmission } from './useGatewaySubmission';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
vi.mock('expo-crypto', () => ({ randomUUID: () => 'answer' }));
vi.mock('../storage/workspaceStore', () => ({ loadValue: vi.fn(async () => null), saveValue: vi.fn(async () => {}) }));
import { useAsyncGatewayQuestions } from './useAsyncGatewayQuestions';

const sessionId = '00000000-0000-4000-8000-000000000001';
const project = { id: 'a', sessionKey: 'a', sessionId, name: 'A', path: '', branch: '', starred: false, threadCount: 0, state: 'idle' as const, updatedAt: 1 };
// A session with a pending question is a multi-page catch-up target, which never probes, so this one has none.
const row = { role: 'user', content: 'Thanks', __openclaw: { id: 'user', runId: 'run' } };

it('probes with the stored cursor on manual refresh, and clearing questions forces the next full discovery read', async () => {
  const discoveryHistory = vi.fn(async (_key: string, read: Record<string, unknown>) => 'cursor' in read
    ? { kind: 'delta', messages: [], deltaCursor: 'c2', sessionInfo: { sessionId } }
    : { sessionKey: 'a', sessionId, messages: [row], deltaCursor: 'c1' });
  const client = { status: 'connected', connectionRevision: 1, discoveryHistory } as unknown as import('./OpenClawClient').OpenClawClient;
  const workspaceHistory = { client, selectedSessionKey: 'other', projects: [project], subscribe: () => () => {}, sessionMessages: () => [] };
  const authority = { current: new HistoryPublicationAuthority(true) };
  const submit = { current: vi.fn() as unknown as ReturnType<typeof useGatewaySubmission> };
  let value!: ReturnType<typeof useAsyncGatewayQuestions>;
  function Component() { value = useAsyncGatewayQuestions({ messages: [], endpoint: 'ws://delta', status: 'connected', authority, submit, workspaceHistory }); return null; }
  const settle = async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); };
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Component />); await settle(); });
    await act(async () => { value.discover(); await settle(); });
    await act(async () => { value.clear(); await settle(); });
    await act(async () => { value.discover(); await settle(); });
    expect(discoveryHistory.mock.calls.map(([, read]) => read)).toEqual([
      { limit: 80, offset: 0, toolResultMaxChars: 256 }, { cursor: 'c1' }, { limit: 80, offset: 0, toolResultMaxChars: 256 },
    ]);
  } finally { await act(async () => root.unmount()); }
});
