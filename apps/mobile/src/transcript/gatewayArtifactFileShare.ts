import { fromByteArray } from 'base64-js';
import type { GatewayArtifactResolver } from '../gateway/gatewayArtifactDownload';
import { abortable, assertActive, PROJECT_FILE_SHARE_CHUNK_BYTES, PROJECT_FILE_SHARE_MAX_BYTES } from '../gateway/projectFileSharing';
import type { OriginalFileShareInput, OriginalFileShareTransfer } from '../projectFiles/useOriginalFileShare';
import type { WorkspaceAttachment } from '../workspace/workspaceTypes';

type Fetcher = (input: string, init: { signal: AbortSignal; credentials: 'omit'; redirect: 'error'; headers: Record<string, string> }) => Promise<Response>;
const INVALID = 'Invalid original file transfer response.';
const MIME_TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/iu;

/** A delivered non-image Gateway artifact the transcript can hand to the native share sheet. */
export function shareableArtifactFile(attachment: WorkspaceAttachment) {
  return !attachment.mimeType.startsWith('image/') && Boolean(attachment.artifactId && attachment.artifactSessionKey && attachment.uri)
    && Number.isSafeInteger(attachment.byteCount) && attachment.byteCount! >= 0;
}

/** Native custody accepts one plain basename; never a host path from a label. */
export function artifactShareFilename(label: string) {
  const name = label.split(/[\\/]/u).pop()!.replace(/[\u0000-\u001f\u007f]/gu, '').trim();
  const encoder = new TextEncoder();
  let bounded = ''; let remaining = 255;
  for (const point of [...name].reverse()) {
    remaining -= encoder.encode(point).length;
    if (remaining < 0) break;
    bounded = point + bounded;
  }
  return bounded && bounded !== '.' && bounded !== '..' ? bounded : 'attachment';
}

/**
 * Resolve one scoped artifact on its originating session, then read exactly
 * its declared bytes from the same-origin ticket. The ticket is the complete
 * authority: no paired-device credential, cookie or redirect, and the
 * capability never leaves this call. Every chunk re-checks cancellation and
 * the minting connection; any mismatch fails closed before native custody.
 */
export async function readGatewayArtifactForSharing(resolve: GatewayArtifactResolver, attachment: WorkspaceAttachment,
  input: OriginalFileShareInput, fetcher: Fetcher = fetch): Promise<OriginalFileShareTransfer> {
  const size = attachment.byteCount!; const { signal } = input;
  if (!shareableArtifactFile(attachment) || size > PROJECT_FILE_SHARE_MAX_BYTES) throw new Error('This file exceeds the 32 MiB sharing limit or has invalid metadata.');
  assertActive(signal);
  const source = await abortable(resolve(attachment.artifactId!, attachment.artifactSessionKey!, signal, 'file'), signal);
  const current = source.current;
  const check = () => { assertActive(signal); if (!current?.()) throw new Error('Gateway connection was replaced.'); };
  check();
  if (source.sizeBytes !== undefined && source.sizeBytes !== size) throw new Error(INVALID);
  const transfer = new AbortController(); let completed = false;
  const stop = () => transfer.abort(); signal.addEventListener('abort', stop, { once: true });
  try {
    const response = await abortable(fetcher(source.uri, { signal: transfer.signal, credentials: 'omit', redirect: 'error', headers: { 'Cache-Control': 'no-store' } }), signal);
    check();
    const length = response.headers.get('content-length')?.trim();
    const reader = response.ok && (!length || length === String(size)) ? response.body?.getReader() : undefined;
    if (!reader) throw new Error(response.ok ? INVALID : 'The original file could not be downloaded.');
    const whole = input.writeChunk ? null : new Uint8Array(size);
    try {
      const pending = new Uint8Array(Math.min(PROJECT_FILE_SHARE_CHUNK_BYTES, size));
      let received = 0; let written = 0; let filled = 0;
      for (;;) {
        const { done, value } = await abortable(reader.read(), signal);
        check();
        if (done) break;
        if (value.byteLength > size - received) throw new Error(INVALID);
        if (whole) whole.set(value, received);
        else for (let at = 0; at < value.byteLength;) {
          const take = Math.min(Math.min(PROJECT_FILE_SHARE_CHUNK_BYTES, size - written) - filled, value.byteLength - at);
          pending.set(value.subarray(at, at + take), filled); filled += take; at += take;
          if (filled === Math.min(PROJECT_FILE_SHARE_CHUNK_BYTES, size - written)) {
            await abortable(input.writeChunk!(written, fromByteArray(pending.subarray(0, filled))), signal);
            check(); written += filled; filled = 0;
          }
        }
        received += value.byteLength;
      }
      if (received !== size) throw new Error(INVALID);
      completed = true;
    } finally {
      if (!completed) await reader.cancel().catch(() => undefined);
    }
    const declared = source.mimeType ?? attachment.mimeType;
    const metadata = { filename: artifactShareFilename(attachment.filename), mimeType: MIME_TYPE.test(declared) && declared.length <= 128 ? declared : 'application/octet-stream', admissible: current! };
    return input.writeChunk ? { ...metadata, streamed: true } : { ...metadata, dataBase64: fromByteArray(whole!) };
  } finally {
    signal.removeEventListener('abort', stop);
    // Expo reader.cancel() stops delivery, not the URLSession request.
    if (!completed) transfer.abort();
  }
}
