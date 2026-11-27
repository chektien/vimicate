/** `image` feeds the image loader; `file` is an original for the native share sheet. */
export type GatewayArtifactKind = 'image' | 'file';
/** `current` reports whether the exact connection that minted the capability is still live. */
export type GatewayArtifactSource = { uri: string; sizeBytes?: number; mimeType?: string; current?: () => boolean };
export type GatewayArtifactResolver = (artifactId: string, sessionKey: string, signal: AbortSignal, expected?: GatewayArtifactKind) => Promise<GatewayArtifactSource>;

const FILE_ARTIFACT_TYPES = new Set(['file', 'audio', 'video']);
const MANAGED_MEDIA_ARTIFACT = /^artifact_managed_media_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const MIME_TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/iu;

/** Validate the scoped artifact response before handing its capability to the image loader or file share. */
export function gatewayArtifactDownloadSource(payload: unknown, endpoint: string, artifactId: string, sessionKey: string, expected: GatewayArtifactKind = 'image'): GatewayArtifactSource {
  const file = expected === 'file';
  const invalid = file ? 'Invalid original file transfer response.' : 'Invalid image artifact response';
  if (!record(payload) || !record(payload.artifact) || payload.artifact.id !== artifactId
    || payload.artifact.sessionKey !== sessionKey || !(file ? FILE_ARTIFACT_TYPES.has(String(payload.artifact.type)) : payload.artifact.type === 'image')
    || !record(payload.artifact.download) || payload.artifact.download.mode !== 'url'
    || typeof payload.url !== 'string') throw new Error(invalid);
  const gateway = new URL(endpoint);
  gateway.protocol = gateway.protocol === 'wss:' ? 'https:' : gateway.protocol === 'ws:' ? 'http:' : gateway.protocol;
  if (!['https:', 'http:'].includes(gateway.protocol)) throw new Error('Invalid artifact endpoint');
  const uri = new URL(payload.url, gateway.origin);
  if (uri.origin !== gateway.origin || uri.username || uri.password
    || !uri.pathname.startsWith(`/api/chat/media/outgoing/${encodeURIComponent(sessionKey)}/`) || !uri.searchParams.get('mediaTicket')) {
    throw new Error(file ? invalid : 'Invalid image artifact capability');
  }
  if (!file) return { uri: uri.toString() };
  // An original is bound to the one managed attachment the artifact names.
  const attachment = artifactId.match(MANAGED_MEDIA_ARTIFACT)?.[1];
  const { sizeBytes, mimeType } = payload.artifact;
  if (!attachment || uri.pathname !== `/api/chat/media/outgoing/${encodeURIComponent(sessionKey)}/${attachment}/full` || uri.hash
    || sizeBytes !== undefined && (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0)
    || mimeType !== undefined && (typeof mimeType !== 'string' || mimeType.length > 128 || !MIME_TYPE.test(mimeType))) throw new Error(invalid);
  return { uri: uri.toString(), ...(typeof sizeBytes === 'number' ? { sizeBytes } : {}), ...(typeof mimeType === 'string' ? { mimeType } : {}) };
}
/** One `artifacts.download` on the connection live now. Its ticket is admitted
 * only while that exact connection stays live; file failures use the wording
 * the share-failure owner already translates. */
export async function requestGatewayArtifact(connection: { endpoint: string | undefined; current: () => boolean; request: () => Promise<unknown> },
  artifactId: string, sessionKey: string, signal: AbortSignal, expected: GatewayArtifactKind = 'image'): Promise<GatewayArtifactSource> {
  const { endpoint, current } = connection; const file = expected === 'file';
  if (!endpoint || !current() || signal.aborted) throw new Error(file ? 'Gateway is not connected' : 'Image connection unavailable');
  const payload = await connection.request();
  if (!current() || signal.aborted) throw new Error(file ? 'Gateway connection was replaced.' : 'Image request retired');
  return { ...gatewayArtifactDownloadSource(payload, endpoint, artifactId, sessionKey, expected), current };
}
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
