import type { IncomingMessage } from 'node:http';

/**
 * Whether the page that opened a WebSocket may do so: one served from this host, or a listed origin.
 *
 * Browsers always send Origin with a WebSocket and pages cannot change it. A request without one comes
 * from a tool, which could send any value it liked, so refusing it would protect nobody.
 */
export function isOriginAllowed({ headers }: IncomingMessage, allowed: readonly string[]): boolean {
  const { origin, host } = headers;
  if (origin === undefined) return true;
  if (allowed.includes(origin)) return true;
  if (!host || !URL.canParse(origin)) return false;
  const page = new URL(origin);
  if (page.protocol !== 'http:' && page.protocol !== 'https:') return false;
  // Parsed the same way as the origin, so a default port written out does not matter.
  const target = `${page.protocol}//${host}`;
  return URL.canParse(target) && new URL(target).host === page.host;
}
