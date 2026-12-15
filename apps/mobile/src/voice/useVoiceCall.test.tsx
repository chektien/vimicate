// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VoiceAudio } from '../../modules/vimicate-voice';
vi.mock('../../modules/vimicate-voice', () => ({ nativeVoiceAudio: { available: false } }));
import { useVoiceCall } from './useVoiceCall';
import { VoiceCallOwner } from './voiceCallOwner';
import type { OpenClawClient } from '../gateway/OpenClawClient';

let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); root = createRoot(document.createElement('div')); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const client = () => ({ status: 'connected', connectionRevision: 1, request: async () => ({}), talk: { has: () => false, subscribe: () => () => undefined, onRetired: () => () => undefined } }) as unknown as OpenClawClient;
const audio = { available: true, permission: async () => 'granted', requestPermission: async () => 'granted', start: async () => ({ route: '' }), enqueuePlayback: () => undefined,
  flushPlayback: () => undefined, stop: async () => undefined, subscribe: () => () => undefined } as VoiceAudio;

it('ends a call silently when the shell unmounts or replaces its owner: no hang-up chime and no microphone held for it', async () => {
  const end = vi.spyOn(VoiceCallOwner.prototype, 'end').mockResolvedValue(undefined);
  function Harness({ current }: { current: OpenClawClient }) { useVoiceCall({ client: current, status: 'connected', projects: [], projectsReady: false, audio }); return null; }
  await act(async () => root.render(<Harness current={client()} />));
  await act(async () => root.render(<Harness current={client()} />));
  await act(async () => root.unmount());
  expect(end.mock.calls).toEqual([['user', false], ['user', false]]);
});
