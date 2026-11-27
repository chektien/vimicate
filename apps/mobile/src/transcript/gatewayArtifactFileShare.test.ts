import { fromByteArray } from 'base64-js';
import { describe, expect, it, vi } from 'vitest';
import type { GatewayArtifactResolver, GatewayArtifactSource } from '../gateway/gatewayArtifactDownload';
import { PROJECT_FILE_SHARE_CHUNK_BYTES, PROJECT_FILE_SHARE_MAX_BYTES } from '../gateway/projectFileSharing';
import type { WorkspaceAttachment } from '../workspace/workspaceTypes';
import { artifactShareFilename, readGatewayArtifactForSharing, shareableArtifactFile } from './gatewayArtifactFileShare';

const size = PROJECT_FILE_SHARE_CHUNK_BYTES * 2 + 17;
const bytes = new Uint8Array(size).map((_, index) => (index * 7) % 256);
const attachment: WorkspaceAttachment = { id: 'a', filename: 'report.pdf', mimeType: 'application/pdf', byteCount: size,
  artifactId: 'artifact_managed_media_synthetic', artifactSessionKey: 'agent:synthetic', uri: 'https://gateway.example/api/chat/media/outgoing/x/y/full',
  headers: { Authorization: 'Bearer synthetic-credential' } };
const ticket = 'https://gateway.example/api/chat/media/outgoing/agent%3Asynthetic/y/full?mediaTicket=synthetic';

function resolver(source: Record<string, unknown> = {}) {
  return vi.fn<GatewayArtifactResolver>(async () => ({ uri: ticket, sizeBytes: size, mimeType: 'application/pdf', current: () => true, ...source }) as GatewayArtifactSource);
}
function without(key: keyof WorkspaceAttachment): WorkspaceAttachment { const copy = { ...attachment }; delete copy[key]; return copy; }
function streamed(parts: Uint8Array[], headers: Record<string, string> = {}) {
  let index = 0; const cancel = vi.fn(async () => undefined);
  const reader = { read: vi.fn(async () => index < parts.length ? { done: false, value: parts[index++]! } : { done: true, value: undefined }), cancel };
  return { response: { ok: true, status: 200, headers: new Headers(headers), body: { getReader: () => reader } } as unknown as Response, reader };
}
function split(source: Uint8Array, step: number) { const out: Uint8Array[] = []; for (let at = 0; at < source.length; at += step) out.push(source.subarray(at, at + step)); return out; }

describe('scoped Gateway artifact original transfer', () => {
  it('admits only delivered non-image artifacts with declared size', () => {
    expect(shareableArtifactFile(attachment)).toBe(true);
    expect(shareableArtifactFile({ ...attachment, mimeType: 'image/png' })).toBe(false);
    expect(shareableArtifactFile(without('artifactId'))).toBe(false);
    expect(shareableArtifactFile(without('artifactSessionKey'))).toBe(false);
    expect(shareableArtifactFile(without('byteCount'))).toBe(false);
    expect(artifactShareFilename('/private/host/../report.pdf')).toBe('report.pdf');
    expect(artifactShareFilename('..')).toBe('attachment');
    expect(artifactShareFilename('bad\u0000name.txt')).toBe('badname.txt');
  });
  it('bounds Unicode filenames by native UTF-8 bytes and retains the extension', () => {
    const bounded = artifactShareFilename('😀'.repeat(70) + '.pdf');
    expect(new TextEncoder().encode(bounded).length).toBeLessThanOrEqual(255);
    expect(bounded.endsWith('.pdf')).toBe(true);
    expect(bounded.includes('�')).toBe(false);
  });
  it('re-chunks the complete original into native custody without credentials or the selected session', async () => {
    const resolve = resolver(); const { response } = streamed(split(bytes, 70000), { 'content-length': String(size) });
    const fetcher = vi.fn(async () => response); const writes: [number, string][] = [];
    const file = await readGatewayArtifactForSharing(resolve, attachment, { signal: new AbortController().signal,
      writeChunk: async (offset, data) => { writes.push([offset, data]); } }, fetcher);
    expect(resolve).toHaveBeenCalledWith('artifact_managed_media_synthetic', 'agent:synthetic', expect.any(AbortSignal), 'file');
    expect(fetcher).toHaveBeenCalledWith(ticket, { signal: expect.any(AbortSignal), credentials: 'omit', redirect: 'error', headers: { 'Cache-Control': 'no-store' } });
    expect(writes.map(([offset]) => offset)).toEqual([0, PROJECT_FILE_SHARE_CHUNK_BYTES, PROJECT_FILE_SHARE_CHUNK_BYTES * 2]);
    expect(writes.map(([offset, data]) => data === fromByteArray(bytes.subarray(offset, offset + PROJECT_FILE_SHARE_CHUNK_BYTES)))).toEqual([true, true, true]);
    expect(file).toMatchObject({ filename: 'report.pdf', mimeType: 'application/pdf', streamed: true });
  });
  it('returns complete bytes for the legacy whole-file native bridge', async () => {
    const { response } = streamed(split(bytes, 4096));
    const file = await readGatewayArtifactForSharing(resolver(), attachment, { signal: new AbortController().signal }, async () => response);
    expect(file).toMatchObject({ dataBase64: fromByteArray(bytes), filename: 'report.pdf' });
  });
  it.each([
    ['oversize body', () => streamed([bytes, new Uint8Array(1)]).response, {}],
    ['truncated body', () => streamed([bytes.subarray(0, size - 1)]).response, {}],
    ['declared length mismatch', () => streamed([bytes], { 'content-length': String(size + 1) }).response, {}],
    ['artifact size mismatch', () => streamed([bytes]).response, { sizeBytes: size - 1 }],
    ['missing connection binding', () => streamed([bytes]).response, { current: undefined }],
  ])('fails closed on %s', async (_name, response, source) => {
    await expect(readGatewayArtifactForSharing(resolver(source), attachment, { signal: new AbortController().signal }, async () => response())).rejects.toThrow();
  });
  it('refuses oversize declarations before resolving a capability', async () => {
    const resolve = resolver();
    await expect(readGatewayArtifactForSharing(resolve, { ...attachment, byteCount: PROJECT_FILE_SHARE_MAX_BYTES + 1 }, { signal: new AbortController().signal }, vi.fn())).rejects.toThrow('32 MiB');
    expect(resolve).not.toHaveBeenCalled();
  });
  it('reports a rejected byte request as a download failure and aborts its native request', async () => {
    let signal!: AbortSignal;
    const fetcher = vi.fn(async (_uri: string, init: { signal: AbortSignal }) => { signal = init.signal; return { ok: false, status: 404, headers: new Headers(), body: null } as unknown as Response; });
    await expect(readGatewayArtifactForSharing(resolver(), attachment, { signal: new AbortController().signal }, fetcher)).rejects.toThrow('could not be downloaded');
    expect(signal.aborted).toBe(true);
  });
  it('stops the transfer when its connection is replaced mid-stream', async () => {
    let live = true; const { response, reader } = streamed(split(bytes, 70000));
    const read = reader.read; reader.read = vi.fn(async () => { const next = await read(); live = false; return next; });
    let signal!: AbortSignal;
    await expect(readGatewayArtifactForSharing(resolver({ current: () => live }), attachment, { signal: new AbortController().signal },
      async (_uri, init) => { signal = init.signal; return response; })).rejects.toThrow('Gateway connection was replaced.');
    expect(reader.cancel).toHaveBeenCalled(); expect(signal.aborted).toBe(true);
  });
  it('cancels a pending resolution and byte read with the owner signal', async () => {
    const owner = new AbortController();
    const pendingResolve = vi.fn<GatewayArtifactResolver>(() => new Promise(() => undefined));
    const resolving = readGatewayArtifactForSharing(pendingResolve, attachment, { signal: owner.signal }, vi.fn());
    owner.abort(new Error('cancelled')); await expect(resolving).rejects.toThrow('cancelled');
    const second = new AbortController(); let transfer!: AbortSignal;
    const reader = { read: vi.fn(() => new Promise<never>(() => undefined)), cancel: vi.fn(async () => undefined) };
    const reading = readGatewayArtifactForSharing(resolver(), attachment, { signal: second.signal }, async (_uri, init) => {
      transfer = init.signal; return { ok: true, headers: new Headers(), body: { getReader: () => reader } } as unknown as Response;
    });
    await vi.waitFor(() => expect(reader.read).toHaveBeenCalled());
    second.abort(new Error('cancelled')); await expect(reading).rejects.toThrow('cancelled');
    expect(transfer.aborted).toBe(true); expect(reader.cancel).toHaveBeenCalled();
  });
});
