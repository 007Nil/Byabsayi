import { randomBytes } from 'node:crypto';
import { connect, type Socket } from 'node:net';

/** One masked WebSocket frame, as clients must send them. Opcode 1 is text and 9 is ping. */
function frame(text: string, opcode: number): Buffer {
  const data = Buffer.from(text);
  const mask = randomBytes(4);
  const header = data.length < 126 ? Buffer.from([0x80 | opcode, 0x80 | data.length]) : Buffer.from([0x80 | opcode, 0x80 | 126, data.length >> 8, data.length & 255]);
  return Buffer.concat([header, mask, data.map((byte, i) => byte ^ mask[i % 4]!)]);
}

/** A client that can misbehave in ways a real one cannot, such as never reading what it is sent. */
export class RawSocket {
  static readonly #open = new Set<RawSocket>();
  readonly tcp: Socket;
  readonly closed: Promise<void>;
  received = '';

  private constructor(tcp: Socket) {
    this.tcp = tcp;
    RawSocket.#open.add(this);
    this.closed = new Promise((resolve) => tcp.once('close', () => resolve()));
    void this.closed.then(() => RawSocket.#open.delete(this));
    tcp.on('error', () => {});
    tcp.on('data', (chunk) => (this.received += chunk.toString('latin1')));
  }

  /** Sends a WebSocket handshake, whatever the server makes of it. */
  static open(url: string, headers: Record<string, string> = {}, path = '/socket.io/?EIO=4&transport=websocket'): RawSocket {
    const { hostname, port, host } = new URL(url);
    const raw = new RawSocket(connect(Number(port), hostname));
    const all = {
      Host: host, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': randomBytes(16).toString('base64'), ...headers,
    };
    const lines = Object.entries(all).map(([name, value]) => `${name}: ${value}\r\n`);
    raw.tcp.write(`GET ${path} HTTP/1.1\r\n${lines.join('')}\r\n`);
    return raw;
  }

  static destroyAll(): void {
    for (const raw of RawSocket.#open) raw.tcp.destroy();
  }

  get isClosed(): boolean {
    return this.tcp.destroyed;
  }

  packet(text: string): void {
    this.tcp.write(frame(text, 1));
  }

  ping(): void {
    this.tcp.write(frame('', 9));
  }

  event(name: string, ...args: unknown[]): void {
    this.packet(`42${JSON.stringify([name, ...args])}`);
  }

  async until(text: string, timeoutMs = 3_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (!this.received.includes(text)) {
      if (Date.now() > end || this.isClosed) throw new Error(`Never received ${text}; got ${this.received.slice(0, 300)}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  /** Joins the default namespace, after which events can be sent. */
  async enter(): Promise<this> {
    await this.until('0{"sid"');
    this.packet('40');
    await this.until('40{"sid"');
    return this;
  }
}
