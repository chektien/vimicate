// @vitest-environment jsdom
import React, { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GatewayArtifactResolver } from '../gateway/gatewayArtifactDownload';
import type { WorkspaceAttachment } from '../workspace/workspaceTypes';

const probe = vi.hoisted(() => ({ share: vi.fn(), begin: vi.fn(), append: vi.fn(), present: vi.fn(), cancel: vi.fn(),
  streamed: false, maximum: 32 * 1024 * 1024, state: 'active', listener: null as ((state: string) => void) | null, measured: () => undefined as void }));
vi.mock('react-native', async () => {
  const { createElement, forwardRef, useImperativeHandle } = await import('react');
  const Host = forwardRef(({ children, accessibilityLabel, accessibilityState, onPress, onAccessibilityTap, disabled }: {
    children?: ReactNode; accessibilityLabel?: string; accessibilityState?: { busy?: boolean }; onPress?: () => void; onAccessibilityTap?: () => void; disabled?: boolean;
  }, ref) => {
    useImperativeHandle(ref, () => ({ measureInWindow: (done: (...args: number[]) => void) => { probe.measured(); done(3, 4, 150, 44); } }));
    return createElement('div', { 'aria-label': accessibilityLabel, 'aria-busy': accessibilityState?.busy, onClick: disabled ? undefined : onAccessibilityTap ?? onPress }, children);
  });
  return { View: Host, Text: Host, Pressable: Host, StyleSheet: { create: (styles: unknown) => styles },
    AppState: { get currentState() { return probe.state; }, addEventListener: (_: string, listener: (state: string) => void) => {
      probe.listener = listener; return { remove: () => { probe.listener = null; } };
    } } };
});
vi.mock('../../modules/vimicate-file-links', () => ({ maximumVimicateFileShareBytes: () => probe.maximum, shareVimicateFile: probe.share,
  isVimicateStreamedFileShareAvailable: () => probe.streamed, beginVimicateFileShare: probe.begin }));
import { GatewayArtifactContext } from '../gateway/GatewayArtifactContext';
import { TranscriptArtifactFileCard } from './TranscriptArtifactFileCard';

const attachment: WorkspaceAttachment = { id: 'doc', filename: 'notes/../report.txt', mimeType: 'text/plain', byteCount: 3,
  artifactId: 'artifact_managed_media_synthetic', artifactSessionKey: 'agent:synthetic', uri: 'https://gateway.example/api/chat/media/outgoing/x/y/full' };
const ticket = 'https://gateway.example/api/chat/media/outgoing/agent%3Asynthetic/y/full?mediaTicket=synthetic';
let root: Root; let node: HTMLDivElement; let fetcher: ReturnType<typeof vi.fn>; let live: boolean;
const resolve = vi.fn<GatewayArtifactResolver>(async () => ({ uri: ticket, sizeBytes: 3, current: () => live }));
const body = () => new Response(new Uint8Array([97, 98, 99]));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); probe.maximum = 32 * 1024 * 1024; probe.state = 'active'; probe.streamed = false; live = true; probe.measured = () => undefined;
  probe.share.mockReset().mockResolvedValue({ status: 'shared' });
  probe.append.mockReset().mockResolvedValue(undefined); probe.present.mockReset().mockResolvedValue({ status: 'shared' });
  probe.cancel.mockReset().mockResolvedValue(undefined);
  probe.begin.mockReset().mockResolvedValue({ append: probe.append, present: probe.present, cancel: probe.cancel });
  resolve.mockClear(); fetcher = vi.fn(async () => body()); vi.stubGlobal('fetch', fetcher);
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
});
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); });
async function render(selected = attachment, resolver: GatewayArtifactResolver | null = resolve) {
  const styles = { card: {}, accessibility: {}, icon: {}, name: {} };
  await act(async () => root.render(<GatewayArtifactContext value={resolver ?? undefined}>
    <TranscriptArtifactFileCard attachment={selected} caption="report.txt · 3 B" onFocus={() => undefined} styles={styles} /></GatewayArtifactContext>));
}
async function click(label = `Open ${attachment.filename}`) { await act(async () => node.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click()); }
function pendingFetch() {
  let finish!: () => void; let signal!: AbortSignal;
  fetcher.mockImplementation((_uri: string, init: { signal: AbortSignal }) => { signal = init.signal; return new Promise(done => { finish = () => done(body()); }); });
  return { finish: () => finish(), signal: () => signal };
}

it('streams the complete original into native custody under a plain basename', async () => {
  probe.streamed = true; await render(); await click();
  expect(probe.begin).toHaveBeenCalledWith('report.txt', 3);
  expect(probe.append).toHaveBeenCalledWith(0, 'YWJj');
  expect(probe.present).toHaveBeenCalledWith({ x: 3, y: 4, width: 150, height: 44 });
  expect(probe.cancel).toHaveBeenCalled(); expect(probe.share).not.toHaveBeenCalled();
});
it('keeps the old whole-file native bridge and refuses binaries without share support before any request', async () => {
  await render(); await click();
  expect(probe.share).toHaveBeenCalledWith('YWJj', 'report.txt', 'text/plain', { x: 3, y: 4, width: 150, height: 44 });
  probe.maximum = 0; await click();
  expect(node.textContent).toContain('Install the next TestFlight build'); expect(resolve).toHaveBeenCalledTimes(1);
});
it('refuses oversize originals and missing Gateway access without resolving', async () => {
  probe.streamed = true; await render({ ...attachment, byteCount: 32 * 1024 * 1024 + 1 }); await click();
  expect(node.textContent).toContain('limited to 32 MiB'); expect(resolve).not.toHaveBeenCalled(); expect(probe.begin).not.toHaveBeenCalled();
  await render(attachment, null); await click();
  expect(node.textContent).toContain('Gateway does not support'); expect(resolve).not.toHaveBeenCalled();
});
it.each(['cancel', 'selection', 'background', 'unmount'])('aborts the byte transfer and never presents after %s', async reason => {
  const p = pendingFetch(); await render(); await click();
  expect(node.textContent).toContain('Downloading original…');
  if (reason === 'cancel') await click(`Cancel download of ${attachment.filename}`);
  if (reason === 'selection') await render({ ...attachment, artifactId: 'artifact_managed_media_other' });
  if (reason === 'background') act(() => { probe.state = 'background'; probe.listener?.('background'); });
  if (reason === 'unmount') await act(async () => root.render(null));
  expect(p.signal().aborted).toBe(true);
  await act(async () => p.finish()); expect(probe.share).not.toHaveBeenCalled();
});
it.each(['transfer', 'presentation'])('fails closed when the minting connection is replaced before %s completes', async stage => {
  probe.streamed = stage === 'presentation';
  if (stage === 'transfer') fetcher.mockImplementation(async () => { live = false; return body(); });
  else probe.measured = () => { live = false; };
  await render(); await click();
  expect(probe.share).not.toHaveBeenCalled(); expect(probe.present).not.toHaveBeenCalled();
  if (stage === 'presentation') expect(probe.cancel).toHaveBeenCalled();
  expect(node.textContent).toContain('The Gateway is disconnected. Wait for it to reconnect, then try sharing again.');
});
it('reports malformed capability and rejected downloads without exposing details, then allows a deliberate retry', async () => {
  resolve.mockRejectedValueOnce(new Error('Invalid original file transfer response.'));
  await render(); await click();
  expect(node.textContent).toContain('could not be verified. Nothing was shared.');
  fetcher.mockResolvedValueOnce(new Response('private token=synthetic', { status: 403 })); await click();
  expect(node.textContent).toContain('The original file could not be downloaded. Try again.'); expect(node.textContent).not.toContain('synthetic');
  await click(); expect(probe.share).toHaveBeenCalledTimes(1);
});
