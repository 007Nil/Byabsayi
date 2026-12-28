import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { addressKey, clientAddress } from '../src/sockets/address.js';
import { RateLimiter } from '../src/sockets/rateLimit.js';

const request = (forwarded?: string, remoteAddress: string | undefined = '10.0.0.1') =>
  ({ headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded }, socket: { remoteAddress } }) as unknown as IncomingMessage;

describe('addressKey', () => {
  it('writes IPv4 one way, however it arrives', () => {
    for (const text of ['203.0.113.7', ' 203.0.113.7 ', '::ffff:203.0.113.7', '::FFFF:cb00:7107', '0:0:0:0:0:ffff:203.0.113.7']) {
      expect(addressKey(text), text).toBe('203.0.113.7');
    }
  });

  it('groups IPv6 by /64', () => {
    const key = '2001:db8:1:2::/64';
    for (const text of ['2001:db8:1:2::1', '2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:2:0:0:0:9%eth0']) expect(addressKey(text), text).toBe(key);
    expect(addressKey('2001:db8:1:3::1')).not.toBe(key);
    expect(addressKey('::1')).toBe('0:0:0:0::/64');
    expect(addressKey('fe80::1%wlan0')).toBe('fe80:0:0:0::/64');
  });

  it('refuses anything else', () => {
    for (const text of ['', 'unknown', '1.2.3', '1.2.3.4:80', '[::1]', 'evil.example', '1.2.3.4 5.6.7.8']) expect(addressKey(text), text).toBeNull();
  });
});

describe('clientAddress', () => {
  const spoofed = '6.6.6.6, 198.51.100.1, 192.0.2.9';

  it('ignores X-Forwarded-For with no trusted proxy', () => {
    expect(clientAddress(request(spoofed), 0)).toBe('10.0.0.1');
  });

  it('counts trusted proxies from the right, so a spoofed left part changes nothing', () => {
    expect(clientAddress(request(spoofed), 1)).toBe('192.0.2.9');
    expect(clientAddress(request(spoofed), 2)).toBe('198.51.100.1');
    expect(clientAddress(request('7.7.7.7, 198.51.100.1, 192.0.2.9'), 2)).toBe('198.51.100.1');
  });

  it('falls back to the TCP peer when the header is missing, short or malformed', () => {
    for (const forwarded of [undefined, '', ' , ', 'unknown', '192.0.2.9, <script>']) expect(clientAddress(request(forwarded), 1), forwarded).toBe('10.0.0.1');
    expect(clientAddress(request('192.0.2.9'), 2)).toBe('10.0.0.1');
    expect(clientAddress(request('192.0.2.9', '::ffff:10.0.0.1'), 2)).toBe('10.0.0.1');
  });
});

describe('RateLimiter', () => {
  it('forgets expired keys once per window, however many there are', () => {
    const limiter = new RateLimiter({ max: 1, windowMs: 100 });
    for (let i = 0; i < 50; i++) limiter.allow(`early${i}`, 1_000);
    expect(limiter.allow('early0', 1_050)).toBe(false);
    expect(limiter.size).toBe(50);
    expect(limiter.allow('late', 1_100)).toBe(true);
    expect(limiter.size).toBe(1);
  });
});
