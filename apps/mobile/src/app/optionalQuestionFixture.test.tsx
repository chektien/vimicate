// @vitest-environment jsdom
// Mounted fixture boundary only. It keeps the isolated optional-question QA
// fixture mounting real controls through the AppShell gateway composition.
// Native geometry and the physical keyboard are not modeled here.
import React, { act, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { createTranscriptBuffer, createTranscriptVimState, handleTranscriptKey } from '../transcript/transcriptVim';
import { buildVisibleTranscriptRenderRows, transcriptNavigationSourceRows } from '../transcript/transcriptVisibleRows';
import { TranscriptActionsProvider } from '../transcript/TranscriptActionsProvider';
import { TranscriptAsyncQuestion } from '../questions/TranscriptAsyncQuestion';
import { routeTranscriptQuestionKey } from '../questions/transcriptQuestionNavigation';
import { useSynchronousState } from './useSynchronousState';
import { useAppShellGateway } from './useAppShellGateway';
import { fixtureMessagesForMode } from './uiFixtureMessages';
import { OPTIONAL_QUESTION_FIXTURE, OPTIONAL_QUESTION_FIXTURE_MODE } from './questionPromptFixture';

const gatewayAsync = vi.hoisted(() => ({ view: () => undefined, handleKey: () => false, ui: { interaction: null, textEditing: null } }));
vi.mock('react-native', () => {
  const Host = ({ children, accessibilityLabel }: { children?: React.ReactNode; accessibilityLabel?: string }) => <div aria-label={accessibilityLabel}>{children}</div>;
  return { View: Host, Pressable: Host, Text: Host, StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 } };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => 'unused' }));
vi.mock('../storage/workspaceStore', () => ({ loadValue: vi.fn(async () => null), saveValue: vi.fn(async () => {}) }));
vi.mock('../questions/QuestionOtherEditor', () => ({ QuestionOtherEditor: () => null }));
vi.mock('../diagnostics/useCommitActivity', () => ({ useCommitActivity: () => undefined }));
// The fixture never reaches the Gateway. Its owner holds no fixture rows.
vi.mock('../gateway/useGatewayWorkspace', () => ({ useGatewayWorkspace: () => ({ sending: false, questions: null, queuedPrompts: null, asyncQuestions: gatewayAsync }) }));

const { title, options } = OPTIONAL_QUESTION_FIXTURE;
const stops = [...options.map((option, index) => `${index + 1}. ${option}`), `${title} Other answer`, 'Submit question answers', 'Collapse question', 'Skip question'];
const event = (key: string) => ({ key, shift: false, control: false, command: false, option: false });
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await act(async () => root.unmount()); vi.unstubAllGlobals(); });

it('keeps the Gateway owner for fixtures whose rows carry no async question', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div'); const root = createRoot(container); roots.push(root);
  const owners: unknown[] = [];
  function Probe({ mode, tick }: { mode: string; tick: number }) {
    const messages = fixtureMessagesForMode(mode, tick)!;
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.some(message => message.asyncQuestion)).toBe(false);
    owners.push(useAppShellGateway({ fixtureMessages: messages }).gateway.asyncQuestions);
    return null;
  }
  for (const mode of ['rich-transcript', 'physical-transcript-pressure', 'flashlist-live-publication-stress']) {
    for (const tick of [0, 1, 2]) await act(async () => root.render(<Probe mode={mode} tick={tick} />));
  }
  expect(owners.length).toBeGreaterThan(0);
  for (const owner of owners) expect(owner).toBe(gatewayAsync);
});

it('mounts the optional question fixture with real controls and walks every control with j/k', async () => {
  const messages = fixtureMessagesForMode(OPTIONAL_QUESTION_FIXTURE_MODE, 0)!;
  const questionIndex = messages.findIndex(message => message.asyncQuestion);
  expect(questionIndex).toBeGreaterThan(0);
  expect(questionIndex).toBeLessThan(messages.length - 1);
  const question = messages[questionIndex]!;
  expect(question.text).toBe([title, ...options.map(option => `- ${option}`)].join('\n'));
  expect(messages.some(message => message.runId || message.asyncQuestionRunOutcome)).toBe(false);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div'); const root = createRoot(container); roots.push(root);
  const buffer = createTranscriptBuffer(messages);
  const sourceRows = transcriptNavigationSourceRows(buildVisibleTranscriptRenderRows(messages, new Set()));
  // The compact card has one visible anchor, its first source row.
  const anchor = buffer.firstRowByMessage[questionIndex]!;
  const afterRow = buffer.firstRowByMessage[questionIndex + 1]!;
  expect(buffer.lastRowByMessage[questionIndex]).toBeGreaterThan(anchor);
  let send!: (key: string) => void;
  let state!: { row: number; interacting: boolean; active: number; cursor: number };
  let submitted = false;
  function Shell() {
    const { gateway } = useAppShellGateway({ fixtureMessages: messages });
    const owner = gateway.asyncQuestions as NonNullable<typeof gateway.asyncQuestions>;
    const [navigation, setNavigation, navigationRef] = useSynchronousState(() => ({ ...createTranscriptVimState(buffer), cursor: { row: 0, column: 0 }, followTail: false }));
    useLayoutEffect(() => {
      send = key => {
        const input = event(key);
        if (!routeTranscriptQuestionKey({ buffer, navigation: navigationRef.current, sourceRows, messages, event: input, handle: owner.handleKey, select: setNavigation, reveal: () => undefined })) {
          setNavigation(handleTranscriptKey(buffer, navigationRef.current, input, sourceRows).state);
        }
      };
      const view = owner.view(question);
      const draft = view && owner.ui.draft(view.record);
      if (view && view.state !== 'pending') submitted = true;
      state = { row: navigation.cursor.row, interacting: owner.ui.interaction === view?.record.id, active: draft?.active ?? -1, cursor: draft?.cursor ?? -1 };
    });
    return <TranscriptActionsProvider gateway={gateway}>
      <TranscriptAsyncQuestion message={question} focused={navigation.cursor.row === anchor} fontScale={1} onFocus={() => undefined} />
    </TranscriptActionsProvider>;
  }
  await act(async () => root.render(<Shell />));
  const labels = () => [...container.querySelectorAll('[aria-label]')].map(node => node.getAttribute('aria-label'));
  expect(container.textContent).not.toContain('controls unavailable');
  expect(labels()).toContain('Optional async agent question');
  for (const label of stops) expect(labels()).toContain(label);
  for (const option of options) expect(container.textContent).toContain(option);

  for (let count = 0; count < 6 && state.row !== anchor; count++) await act(async () => send('j'));
  expect(state).toMatchObject({ row: anchor, interacting: false });
  const path = stops.map((_, index) => index < options.length + 1 ? { active: 0, cursor: index } : { active: 1, cursor: index - options.length - 1 });
  for (const expected of path) {
    await act(async () => send('j'));
    expect(state).toMatchObject({ row: anchor, interacting: true, ...expected });
  }
  await act(async () => send('j')); expect(state).toMatchObject({ row: afterRow, interacting: false });
  for (const expected of [...path].reverse()) {
    await act(async () => send('k'));
    expect(state).toMatchObject({ row: anchor, interacting: true, ...expected });
  }
  await act(async () => send('k')); expect(state).toMatchObject({ row: anchor, interacting: false });
  expect(submitted).toBe(false);
  expect(gatewayAsync.view()).toBeUndefined();
});
