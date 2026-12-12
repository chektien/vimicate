import type { GatewayProfile } from './setupCode';

/** `issuedAt` is the issuing surface's device clock (ms); records written before it existed lack it. */
export type StoredCredential = { kind: string; token: string; scopes?: string[]; authorityGeneration?: string; issuedAt?: number };
type StoredEndpoint = { host: string; port: number; useTLS: boolean; path?: string; sessionKey: string };

export function profileFromSharedRecords(credentialJSON: string, endpointJSON: string): GatewayProfile | null {
  try {
    const credential = JSON.parse(credentialJSON) as StoredCredential;
    const endpoint = JSON.parse(endpointJSON) as StoredEndpoint;
    if (credential.kind !== 'pairedDeviceToken' || !credential.token || !endpoint.host || !endpoint.port) return null;
    const scheme = endpoint.useTLS ? 'wss' : 'ws';
    const defaultPort = endpoint.useTLS ? 443 : 80;
    const port = endpoint.port === defaultPort ? '' : `:${endpoint.port}`;
    const path = endpoint.path && endpoint.path !== '/' ? (endpoint.path.startsWith('/') ? endpoint.path : `/${endpoint.path}`) : '';
    const profile: GatewayProfile = {
      endpoint: `${scheme}://${endpoint.host}${port}${path}`,
      credentialKind: 'deviceToken',
      credential: credential.token,
      sessionKey: endpoint.sessionKey || 'agent:main:direct:vimicate-ios',
      scopes: Array.isArray(credential.scopes) ? credential.scopes.filter((scope): scope is string => typeof scope === 'string') : [],
      authoritySource: 'sharedKeychain',
    };
    if (typeof credential.issuedAt === 'number' && Number.isFinite(credential.issuedAt)) profile.tokenIssuedAt = credential.issuedAt;
    return profile;
  } catch { return null; }
}

/**
 * Whether two endpoints name the same gateway: scheme, host, port and path. The shared record's
 * endpoint is rebuilt from its parts and the private one comes from the setup code, so both are
 * normalised through `URL` (default ports, host case, a trailing slash) first.
 */
export function sameGatewayEndpoint(a: string, b: string): boolean {
  const parts = (endpoint: string) => {
    const url = new URL(endpoint);
    const scheme = url.protocol.toLowerCase();
    const port = url.port || (scheme === 'wss:' || scheme === 'https:' ? '443' : '80');
    return `${scheme}//${url.hostname.toLowerCase()}:${port}${url.pathname.replace(/\/+$/, '')}`;
  };
  try { return parts(a) === parts(b); } catch { return false; }
}
