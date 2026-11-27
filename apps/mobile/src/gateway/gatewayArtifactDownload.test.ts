import { describe, expect, it, vi } from 'vitest';
import { gatewayArtifactDownloadSource } from './gatewayArtifactDownload';
vi.mock('expo-crypto', () => ({ randomUUID: () => 'request-one' }));
vi.mock('expo-device', () => ({ isDevice: false, deviceType: 2, DeviceType: { PHONE: 1, TABLET: 2 } }));
vi.mock('../../modules/vimicate-diagnostics', () => ({ recordGatewayDiagnostic: () => undefined }));
vi.mock('./deviceIdentity', () => ({ buildDeviceAuth: async () => ({}), loadOrCreateIdentity: async () => ({}) }));
vi.mock('./mobileBootstrap', () => ({ bootstrapMobileOperator: async () => ({ deviceToken: '', scopes: [] }) }));
import { OpenClawClient } from './OpenClawClient';

const artifactId = 'artifact_managed_image_fixture';
const sessionKey = 'agent:fixture:images';
const path = `/api/chat/media/outgoing/${encodeURIComponent(sessionKey)}/fixture/full?mediaTicket=fixture`;
const artifact = { id: artifactId, sessionKey, type: 'image', download: { mode: 'url' } };
const payload = { artifact, url: path };

describe('paired image artifact response', () => {
  it('resolves the scoped relative capability on the paired Gateway origin', () => {
    expect(gatewayArtifactDownloadSource(payload, 'wss://gateway.example/socket', artifactId, sessionKey))
      .toEqual({ uri: `https://gateway.example${path}` });
  });
  it.each([
    { ...payload, artifact: { ...artifact, id: 'another' } },
    { ...payload, artifact: { ...artifact, sessionKey: 'another' } },
    { ...payload, artifact: { ...artifact, type: 'file' } },
    { ...payload, url: `https://another.example${path}` },
    { ...payload, url: path.replace(encodeURIComponent(sessionKey), 'another') },
    { ...payload, url: path.split('?')[0] },
    { ...payload, url: '/__openclaw__/assistant-media?mediaTicket=fixture' },
  ])('rejects an unrelated or unscoped response %#', (value) => {
    expect(() => gatewayArtifactDownloadSource(value, 'wss://gateway.example', artifactId, sessionKey)).toThrow();
  });
  it('rejects a late RPC result after the connection retires', async () => {
    const client = new OpenClawClient();
    Object.assign(client, { status: 'connected', profile: { endpoint: 'wss://gateway.example' } });
    let resolve!: (value: unknown) => void;
    const request = vi.spyOn(client, 'request').mockReturnValue(new Promise(done => { resolve = done; }));
    const result = client.resolveArtifact(artifactId, sessionKey, new AbortController().signal);
    expect(request).toHaveBeenCalledWith('artifacts.download', { artifactId, sessionKey }, 15000);
    client.disconnect(); resolve(payload);
    await expect(result).rejects.toThrow('retired');
  });
  it('does not admit a cancelled image request', async () => {
    const client = new OpenClawClient();
    const request = vi.spyOn(client, 'request');
    const controller = new AbortController(); controller.abort();
    await expect(client.resolveArtifact(artifactId, sessionKey, controller.signal)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it('rejects a late file resolution and binds its capability to the minting connection', async () => {
    const client = new OpenClawClient();
    Object.assign(client, { status: 'connected', profile: { endpoint: 'wss://gateway.example' } });
    vi.spyOn(client, 'request').mockResolvedValue({ artifact: fileArtifact, url: filePath });
    const source = await client.resolveArtifact(fileArtifactId, sessionKey, new AbortController().signal, 'file');
    expect(source).toMatchObject({ uri: `https://gateway.example${filePath}`, sizeBytes: 5, mimeType: 'application/pdf' });
    expect(source.current?.()).toBe(true);
    client.disconnect();
    expect(source.current?.()).toBe(false);
  });
});

const attachmentId = '0b8c5c1e-1f6a-4c3b-9d2e-6a7b8c9d0e1f';
const fileArtifactId = `artifact_managed_media_${attachmentId}`;
const filePath = `/api/chat/media/outgoing/${encodeURIComponent(sessionKey)}/${attachmentId}/full?mediaTicket=fixture`;
const fileArtifact = { id: fileArtifactId, sessionKey, type: 'file', sizeBytes: 5, mimeType: 'application/pdf', download: { mode: 'url' } };
const filePayload = { artifact: fileArtifact, url: filePath };

describe('paired file artifact response', () => {
  it('resolves the original of exactly the named managed attachment on the paired origin', () => {
    expect(gatewayArtifactDownloadSource(filePayload, 'wss://gateway.example', fileArtifactId, sessionKey, 'file'))
      .toEqual({ uri: `https://gateway.example${filePath}`, sizeBytes: 5, mimeType: 'application/pdf' });
    expect(gatewayArtifactDownloadSource({ ...filePayload, artifact: { ...fileArtifact, type: 'audio', sizeBytes: undefined, mimeType: undefined } },
      'wss://gateway.example', fileArtifactId, sessionKey, 'file')).toEqual({ uri: `https://gateway.example${filePath}` });
  });
  it('keeps image and file expectations disjoint', () => {
    expect(() => gatewayArtifactDownloadSource(filePayload, 'wss://gateway.example', fileArtifactId, sessionKey)).toThrow();
    expect(() => gatewayArtifactDownloadSource(payload, 'wss://gateway.example', artifactId, sessionKey, 'file')).toThrow();
  });
  it.each([
    { ...filePayload, artifact: { ...fileArtifact, id: 'another' } },
    { ...filePayload, artifact: { ...fileArtifact, sessionKey: 'another' } },
    { ...filePayload, artifact: { ...fileArtifact, type: 'image' } },
    { ...filePayload, artifact: { ...fileArtifact, download: { mode: 'bytes' } } },
    { ...filePayload, artifact: { ...fileArtifact, sizeBytes: -1 } },
    { ...filePayload, artifact: { ...fileArtifact, sizeBytes: '5' } },
    { ...filePayload, artifact: { ...fileArtifact, mimeType: 'text/html; charset=utf-8' } },
    { ...filePayload, url: `https://another.example${filePath}` },
    { ...filePayload, url: `https://user:secret@gateway.example${filePath}` },
    { ...filePayload, url: filePath.replace(attachmentId, '1b8c5c1e-1f6a-4c3b-9d2e-6a7b8c9d0e1f') },
    { ...filePayload, url: filePath.replace('/full', '/thumbnail') },
    { ...filePayload, url: filePath.split('?')[0] },
    { ...filePayload, url: `${filePath}#fragment` },
    { ...filePayload, url: 42 },
    null,
  ])('rejects an unrelated, malformed or unscoped file response %#', (value) => {
    expect(() => gatewayArtifactDownloadSource(value, 'wss://gateway.example', fileArtifactId, sessionKey, 'file')).toThrow('Invalid original file transfer response.');
  });
});
