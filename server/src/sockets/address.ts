import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

/** The eight 16-bit groups of a valid IPv6 address, which may have been written in any form. */
function ipv6Groups(address: string): number[] {
  // The URL parser rewrites every spelling, dotted IPv4 endings included, to plain hexadecimal groups.
  const [head = '', tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::');
  const parse = (part: string): number[] => (part ? part.split(':').map((group) => parseInt(group, 16)) : []);
  if (tail === undefined) return parse(head);
  const [start, end] = [parse(head), parse(tail)];
  return [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end];
}

/**
 * The key limits are counted under: an IPv4 address, or the /64 network of an IPv6 address, since one
 * customer usually controls all of a /64. Null if the text is not an address.
 */
export function addressKey(text: string): string | null {
  const address = text.trim().split('%', 1)[0] ?? '';
  const version = isIP(address);
  if (version === 4) return address;
  if (version === 0) return null;
  const groups = ipv6Groups(address);
  const [high = 0, low = 0] = groups.slice(6);
  const isMappedIpv4 = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (isMappedIpv4) return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
}

/**
 * Who is connecting, as a key for limits. Each trusted proxy appends the address it was called from to
 * X-Forwarded-For, so with N proxies the client is Nth from the right. Anything further left was sent
 * by the client and may be a lie. Falls back to the TCP peer when the header cannot be used.
 */
export function clientAddress(request: IncomingMessage, trustedHops: number): string {
  const peer = addressKey(request.socket.remoteAddress ?? '') ?? 'unknown';
  if (trustedHops === 0) return peer;
  // Node joins repeated headers with commas, in order.
  const forwarded = String(request.headers['x-forwarded-for'] ?? '').split(',');
  return addressKey(forwarded.at(-trustedHops) ?? '') ?? peer;
}
