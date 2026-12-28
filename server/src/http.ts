import { STATUS_CODES, type IncomingMessage, type ServerResponse } from 'node:http';
import type { ErrorRequestHandler, RequestHandler } from 'express';

const HSTS_SECONDS = 365 * 24 * 60 * 60;
/** A name or IPv4 address with an optional port. Nothing here can end a policy directive or start another. */
const PLAIN_HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:\d{1,5})?$/i;

/** 'self' covers WebSockets in current browsers. Older Safari needs the address spelled out. */
function socketSources(publicOrigin: string | undefined, host: string | undefined): string {
  if (publicOrigin) return ` ${publicOrigin.replace(/^http/, 'ws')}`;
  return host && PLAIN_HOST.test(host) ? ` ws://${host} wss://${host}` : '';
}

/**
 * Sets the security headers on any response. `publicOrigin` is where players open the game, if that is
 * known; HSTS is sent only when it is https, so that play over plain HTTP on a local network keeps working.
 */
export function setSecurityHeaders(req: IncomingMessage, res: ServerResponse, publicOrigin: string | undefined): void {
  // No allowance for styles: React and framer-motion set them through the DOM, which the policy permits.
  const policy = [
    "default-src 'self'",
    `connect-src 'self'${socketSources(publicOrigin, req.headers.host)}`,
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ];
  res.setHeader('Content-Security-Policy', policy.join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (publicOrigin?.startsWith('https:')) res.setHeader('Strict-Transport-Security', `max-age=${HSTS_SECONDS}`);
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).type('text').send('Not Found');
};

/** Express's own error page shows stack traces and paths unless NODE_ENV is production. This never does. */
export const plainError: ErrorRequestHandler = (error: unknown, req, res, _next) => {
  const claimed = (error as { status?: unknown } | null)?.status;
  const status = typeof claimed === 'number' && claimed >= 400 && claimed < 600 ? claimed : 500;
  if (status >= 500) console.error(`${req.method} ${JSON.stringify(req.path)} failed`, error);
  if (res.headersSent) return void req.socket.destroy();
  res.status(status).type('text').send(STATUS_CODES[status] ?? 'Error');
};
