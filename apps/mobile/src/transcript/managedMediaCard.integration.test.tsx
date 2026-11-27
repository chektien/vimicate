// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { fromByteArray } from 'base64-js';
import { expect, it, vi } from 'vitest';
import type { WorkspaceAttachment } from '../workspace/workspaceTypes';

const media = vi.hoisted(() => ({ requested: [] as unknown[], share: vi.fn(), streamed: false }));

vi.mock('react-native', async () => {
  const { createElement, forwardRef, useImperativeHandle } = await import('react');
  const Host = forwardRef(({ children, accessibilityRole, accessibilityLabel, accessibilityHint, accessibilityState, onPress, onAccessibilityTap, disabled }: {
    children?: React.ReactNode; accessibilityRole?: string; accessibilityLabel?: string; accessibilityHint?: string; accessibilityState?: { disabled?: boolean };
    onPress?: (event: { stopPropagation: () => void }) => void; onAccessibilityTap?: () => void; disabled?: boolean;
  }, ref) => {
    useImperativeHandle(ref, () => ({ measureInWindow: (done: (...args: number[]) => void) => done(1, 2, 150, 44) }));
    return createElement(accessibilityRole === 'button' ? 'button' : 'div', {
      role: accessibilityRole, 'aria-label': accessibilityLabel, 'aria-description': accessibilityHint, 'aria-disabled': accessibilityState?.disabled,
      'data-has-accessibility-tap': String(Boolean(onAccessibilityTap)), disabled: Boolean(disabled || accessibilityState?.disabled),
      onClick: disabled || accessibilityState?.disabled ? undefined : (onAccessibilityTap ?? onPress),
    }, children);
  });
  return { View: Host, Text: Host, Pressable: Host, Image: (props: object) => createElement('img', props),
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1, absoluteFill: {} },
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) } };
});
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../modules/vimicate-file-links', () => ({ maximumVimicateFileShareBytes: () => 32 * 1024 * 1024, shareVimicateFile: media.share,
  isVimicateStreamedFileShareAvailable: () => media.streamed, beginVimicateFileShare: vi.fn() }));
vi.mock('./useGatewayImage', () => ({
  useGatewayImage: (attachment: WorkspaceAttachment) => {
    media.requested.push(attachment);
    return { source: { uri: 'data:image/png;base64,iVBORw==' }, phase: 'decoded', imageKey: 1, retryImage: () => undefined, onLoad: () => undefined, onError: () => undefined };
  },
}));
vi.mock('../questions/QuestionOtherEditor', () => ({ QuestionOtherEditor: () => null }));

import { TranscriptSourceRow } from './TranscriptSourceRow';
import { buildVisibleTranscriptRenderRows } from './transcriptVisibleRows';
import { createTranscriptBuffer, createTranscriptVimState } from './transcriptVim';
import { projectTranscriptDisplayGroups } from './transcriptDisplayProjection';
import { messagesFromPayload } from '../workspace/historyMessageProjection';
import { decorateGatewayMedia } from '../gateway/gatewayMedia';
import { GatewayArtifactContext } from '../gateway/GatewayArtifactContext';
import { gatewayArtifactDownloadSource, type GatewayArtifactResolver } from '../gateway/gatewayArtifactDownload';

const attachmentId = '0b8c5c1e-1f6a-4c3b-9d2e-6a7b8c9d0e1f';
const url = `/api/chat/media/outgoing/synthetic/${attachmentId}/full`;
const bytes = new Uint8Array(45022).map((_, index) => index % 251);
const part = (label: string, mimeType: string, kind = 'document', artifactId = `artifact_managed_media_${attachmentId}`) =>
  ({ type: 'attachment', attachment: { artifactId, url, kind, label, mimeType, sizeBytes: 45022 } });

it('opens delivered message-tool files through the scoped artifact share path and keeps images on the image owner', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  media.share.mockReset().mockResolvedValue({ status: 'shared' });
  const fetcher = vi.fn(async () => new Response(bytes, { headers: { 'content-length': String(bytes.length) } }));
  vi.stubGlobal('fetch', fetcher);
  const resolve = vi.fn<GatewayArtifactResolver>(async (artifactId, sessionKey, _signal, expected) => ({
    ...gatewayArtifactDownloadSource({ artifact: { id: artifactId, sessionKey, type: 'file', sizeBytes: 45022, mimeType: 'application/pdf', download: { mode: 'url' } },
      url: `${url}?mediaTicket=synthetic-ticket` }, 'wss://gateway.example', artifactId, sessionKey, expected), current: () => true }));
  const container = document.createElement('div'); const root = createRoot(container);
  const openMedia = vi.fn();
  const content = [{ type: 'text', text: 'Files attached.' }, part('x.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    part('x.pdf', 'application/pdf'), part('x.txt', 'text/plain'), part('x.png', 'image/png', 'image', 'artifact_managed_image_synthetic')];
  const rows = messagesFromPayload({ sessionKey: 'synthetic', messages: [{ role: 'assistant', content, __openclaw: { id: 'mirror' } }] });
  const [message] = projectTranscriptDisplayGroups(decorateGatewayMedia(rows, 'wss://gateway.example', 'synthetic-credential', 'synthetic'));
  const row = buildVisibleTranscriptRenderRows([message!], new Set()).at(-1)!;
  try {
    await act(async () => root.render(<GatewayArtifactContext value={resolve}><TranscriptSourceRow
      row={row} navigation={createTranscriptVimState(createTranscriptBuffer([message!]))} focused fontScale={1} gutterWidth={32}
      sourceNavigationIndex={0} cursorNavigationIndex={0} onPress={() => {}}
      onToggleFold={() => {}} onApprovalDecision={() => {}} onOpenMedia={openMedia} onRecoverMessage={() => {}}
    /></GatewayArtifactContext>));
    for (const filename of ['x.docx', 'x.pdf', 'x.txt']) {
      const card = container.querySelector(`[role="button"][aria-label="Open ${filename}"]`) as HTMLElement;
      expect(card).not.toBeNull();
      expect(card.getAttribute('aria-disabled')).toBe('false');
      expect(card.dataset.hasAccessibilityTap).toBe('true');
      expect(card.getAttribute('aria-description')).toContain('share sheet');
      expect(container.textContent).toContain(`${filename} · 45.0 KB`);
    }
    expect(resolve).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
    await act(async () => (container.querySelector('[role="button"][aria-label="Open x.pdf"]') as HTMLElement).click());
    expect(resolve).toHaveBeenCalledWith(`artifact_managed_media_${attachmentId}`, 'synthetic', expect.any(AbortSignal), 'file');
    expect(fetcher).toHaveBeenCalledWith(`https://gateway.example${url}?mediaTicket=synthetic-ticket`, expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
    const init = (fetcher.mock.calls[0] as unknown[])[1] as { headers?: Record<string, string> };
    expect(JSON.stringify(init.headers ?? {})).not.toContain('synthetic-credential');
    expect(media.share).toHaveBeenCalledWith(fromByteArray(bytes), 'x.pdf', 'application/pdf', { x: 1, y: 2, width: 150, height: 44 });
    expect(openMedia).not.toHaveBeenCalled();
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(media.requested).toEqual([expect.objectContaining({ artifactId: 'artifact_managed_image_synthetic', artifactSessionKey: 'synthetic', filename: 'x.png' })]);
    const image = container.querySelector('[role="button"][aria-label="Open x.png"]') as HTMLElement;
    await act(async () => image.click());
    expect(openMedia).toHaveBeenCalledWith(message!.attachments![3]!.id);
    expect(resolve).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
