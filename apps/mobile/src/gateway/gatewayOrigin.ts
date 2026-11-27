/** React Native's URL reports an origin only for http(s), so read the
 * WebSocket authority directly. Credentials and malformed ports never match. */
export function gatewayOrigin(endpoint: string) {
  const match = /^(wss?):\/\/([^/?#@\s]+)(?:[/?#]|$)/i.exec(endpoint);
  if (!match) return null;
  const scheme = match[1]!.toLowerCase();
  const authority = /^(?:\[([0-9a-f:.]+)\]|([^:\[\]]+))(?::(\d{1,5}))?$/i.exec(match[2]!);
  if (!authority) return null;
  const host = authority[1] === undefined ? authority[2]!.toLowerCase() : canonicalIPv6(authority[1]);
  if (!host) return null;
  const port = authority[3] === undefined ? '' : String(Number(authority[3]));
  return `${scheme}://${host}${port && port !== (scheme === 'wss' ? '443' : '80') ? `:${port}` : ''}`;
}

/** A configured origin must be written in its canonical spelling. Bracketed
 * IPv6 literals are compared by value instead. */
export function isConfiguredGatewayOrigin(value: unknown): value is string {
  return typeof value === 'string' && (gatewayOrigin(value) === value
    || /^wss?:\/\/\[[0-9a-f:.]+\](?::\d{1,5})?$/.test(value) && gatewayOrigin(value) !== null);
}

/** One spelling per IPv6 address: zero-padded hextets, no compression. */
function canonicalIPv6(address: string) {
  // An embedded IPv4 suffix is the last two hextets in dotted form.
  const octet = '(0|[1-9]\\d{0,2})';
  const dotted = new RegExp(`^(.*:)${octet}\\.${octet}\\.${octet}\\.${octet}$`).exec(address);
  if (dotted) {
    const bytes = dotted.slice(2).map(Number);
    if (bytes.some(byte => byte > 255)) return null;
    address = `${dotted[1]}${((bytes[0]! << 8) | bytes[1]!).toString(16)}:${((bytes[2]! << 8) | bytes[3]!).toString(16)}`;
  } else if (address.includes('.')) return null;
  const halves = address.toLowerCase().split('::');
  if (halves.length > 2) return null;
  const groups = (half: string) => half ? half.split(':') : [];
  const head = groups(halves[0]!); const tail = halves.length === 2 ? groups(halves[1]!) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  return all.every(group => /^[0-9a-f]{1,4}$/.test(group)) ? `[${all.map(group => group.padStart(4, '0')).join(':')}]` : null;
}
