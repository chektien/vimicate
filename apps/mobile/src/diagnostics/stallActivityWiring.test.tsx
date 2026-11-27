// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const noted = vi.hoisted(() => [] as unknown[][]);
vi.mock('./stallRecorder', async original => ({ ...await original<typeof import('./stallRecorder')>(), noteStallActivity: (...args: unknown[]) => { noted.push(args); } }));
import { dispatchGatewayEventSafely } from '../gateway/gatewayEventDispatch';
import { useWorkspaceHardwareKeys } from '../keyboard/useWorkspaceHardwareKeys';
import { useCommitActivity } from './useCommitActivity';

beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); noted.length = 0; });
afterEach(() => { vi.unstubAllGlobals(); });

it('labels keys by pane, events by known name and commits by pane, and passes nothing else', async () => {
  const root = createRoot(document.createElement('div')); let keys!: ReturnType<typeof useWorkspaceHardwareKeys>;
  function Probe() { useCommitActivity('commit rail'); keys = useWorkspaceHardwareKeys(() => {}, () => ({ pane: 'projects', pending: 'secret', commandLineActive: false, scope: 'agent:main:secret' }), 'agent:main:secret'); return null; }
  await act(async () => root.render(<Probe />)); await act(async () => root.render(<Probe />));
  keys.onHardwareKey({ key: 's', text: 'secret', isRepeat: false, control: false, shift: false, option: false, command: false } as never);
  dispatchGatewayEventSafely({ type: 'event', event: 'chat', payload: { sessionKey: 'agent:main:secret', message: 'secret' } }, () => {}, () => {});
  dispatchGatewayEventSafely({ type: 'event', event: 'agent:main:secret' }, () => { throw new Error('secret'); }, () => {});
  expect(noted).toEqual([['commit rail'], ['commit rail'], ['key projects'], ['event chat'], ['event other']]);
  await act(async () => root.unmount());
});
