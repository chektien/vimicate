// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const audio = vi.hoisted(() => ({ available: false, permission: async () => 'undetermined', requestPermission: async () => 'denied', start: async () => ({ route: '' }), enqueuePlayback: () => undefined, flushPlayback: () => undefined, stop: async () => undefined, subscribe: () => () => undefined }));
vi.mock('../../modules/vimicate-voice', () => ({ nativeVoiceAudio: audio }));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) }, Linking: { openSettings: async () => undefined },
  View: () => null, Text: () => null, Pressable: () => null, StyleSheet: { create: (styles: unknown) => styles },
}));
import { useAppShellVoice, type AppShellVoice } from './useAppShellVoice';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); container = document.createElement('div'); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

const client = { status: 'connected', connectionRevision: 1, request: async () => ({}), talk: { has: () => false, subscribe: () => () => undefined, arm: () => 'id', disarm: () => undefined, expectLate: () => undefined } };
const project = { kind: 'thread', sessionKey: 'agent:main:thread-a', sessionId: 'a', name: 'A', projectName: 'P' } as unknown as WorkspaceProject;
const promptControl = async (available: boolean) => {
  audio.available = available;
  let seen: AppShellVoice | undefined;
  function Harness() { seen = useAppShellVoice({ voiceClient: client, status: 'connected', projects: [project], projectsReady: true, submit: async () => undefined } as never, project, () => undefined, { activate: () => undefined, orderedProjects: [project] }); return null; }
  await act(async () => root.render(<Harness />));
  return seen!.prompt;
};

it('offers the composer voice slot only when the native audio module is present', async () => {
  expect(await promptControl(false)).toBeNull();
  await act(async () => root.unmount());
  root = createRoot(container);
  expect(await promptControl(true)).toMatchObject({ liveHere: false, liveElsewhere: false });
});
