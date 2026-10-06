import net from 'node:net';
import tls from 'node:tls';

/**
 * Minimal Redis client (RESP2) over node:net: just enough for EVALSHA/EVAL/PING/SCRIPT LOAD.
 * Deliberately tiny so the project needs no extra dependency for one Lua call. One lazily opened
 * connection, commands pipelined in order, per-command timeout, reconnect on the next command.
 * Every failure rejects (never resolves with a guess) so callers can apply their fail-open/closed policy.
 */
export class RedisUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RedisUnavailableError';
  }
}

type Reply = string | number | null | Reply[] | Error;
interface Pending { resolve: (v: Reply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

export interface RespClientOptions { url: string; commandTimeoutMs?: number; connectTimeoutMs?: number }

export class RespClient {
  private socket: net.Socket | null = null;
  private connecting: Promise<net.Socket> | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private queue: Pending[] = [];
  private readonly host: string;
  private readonly port: number;
  private readonly password?: string;
  private readonly username?: string;
  private readonly db: number;
  private readonly useTls: boolean;
  private readonly commandTimeoutMs: number;
  private readonly connectTimeoutMs: number;

  constructor(opts: RespClientOptions) {
    const u = new URL(opts.url);
    this.useTls = u.protocol === 'rediss:';
    this.host = u.hostname;
    this.port = u.port ? Number(u.port) : 6379;
    this.username = u.username ? decodeURIComponent(u.username) : undefined;
    this.password = u.password ? decodeURIComponent(u.password) : undefined;
    const dbPath = u.pathname.replace('/', '');
    this.db = dbPath ? Number(dbPath) : 0;
    this.commandTimeoutMs = opts.commandTimeoutMs ?? 500;
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 1000;
  }

  async command(...args: (string | number)[]): Promise<Reply> {
    const socket = await this.connect();
    return this.send(socket, args);
  }

  async close(): Promise<void> {
    const s = this.socket;
    this.socket = null;
    this.connecting = null;
    if (s) await new Promise<void>((r) => s.end(() => r()));
  }

  private send(socket: net.Socket, args: (string | number)[]): Promise<Reply> {
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        // A timed-out command leaves the stream in an unknown state: drop the connection.
        this.fail(new RedisUnavailableError('Redis command timed out'));
      }, this.commandTimeoutMs);
      this.queue.push({ resolve, reject, timer });
      let out = `*${args.length}\r\n`;
      for (const a of args) {
        const s = String(a);
        out += `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
      }
      socket.write(out, (err) => {
        if (err) this.fail(new RedisUnavailableError('Redis write failed'));
      });
    });
  }

  private connect(): Promise<net.Socket> {
    if (this.socket && !this.socket.destroyed) return Promise.resolve(this.socket);
    if (this.connecting) return this.connecting;
    this.connecting = new Promise<net.Socket>((resolve, reject) => {
      const onConnected = (s: net.Socket) => {
        s.removeAllListeners('error');
        s.on('error', () => this.fail(new RedisUnavailableError('Redis connection error')));
        s.on('close', () => this.fail(new RedisUnavailableError('Redis connection closed')));
        s.on('data', (d) => this.onData(d));
        this.socket = s;
        this.buffer = Buffer.alloc(0);
        const init: (string | number)[][] = [];
        if (this.password) init.push(this.username ? ['AUTH', this.username, this.password] : ['AUTH', this.password]);
        if (this.db) init.push(['SELECT', this.db]);
        Promise.all(init.map((cmd) => this.send(s, cmd))).then(
          () => resolve(s),
          () => reject(new RedisUnavailableError('Redis authentication/selection failed')),
        );
      };
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new RedisUnavailableError('Redis connect timed out'));
      }, this.connectTimeoutMs);
      const sock = this.useTls
        ? tls.connect({ host: this.host, port: this.port, servername: this.host }, () => { clearTimeout(timer); onConnected(sock); })
        : net.connect({ host: this.host, port: this.port }, () => { clearTimeout(timer); onConnected(sock); });
      sock.once('error', () => {
        clearTimeout(timer);
        reject(new RedisUnavailableError('Redis connection refused or unreachable'));
      });
    }).finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private fail(err: Error): void {
    const s = this.socket;
    this.socket = null;
    if (s) { s.removeAllListeners(); s.on('error', () => {}); s.destroy(); }
    const pending = this.queue;
    this.queue = [];
    this.buffer = Buffer.alloc(0);
    for (const p of pending) { clearTimeout(p.timer); p.reject(err); }
  }

  private onData(chunk: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    for (;;) {
      const parsed = parseReply(this.buffer, 0);
      if (!parsed) return;
      this.buffer = this.buffer.subarray(parsed.next);
      const p = this.queue.shift();
      if (!p) continue;
      clearTimeout(p.timer);
      if (parsed.value instanceof Error) p.reject(parsed.value);
      else p.resolve(parsed.value);
    }
  }
}

/** Returns null when the buffer does not yet hold a complete reply. Exported for tests. */
export function parseReply(buf: Buffer, offset: number): { value: Reply; next: number } | null {
  if (offset >= buf.length) return null;
  const lineEnd = buf.indexOf('\r\n', offset, 'latin1');
  if (lineEnd === -1) return null;
  const type = String.fromCharCode(buf[offset]!);
  const line = buf.toString('latin1', offset + 1, lineEnd);
  const after = lineEnd + 2;
  switch (type) {
    case '+': return { value: line, next: after };
    case '-': return { value: new Error(line), next: after };
    case ':': return { value: Number(line), next: after };
    case '$': {
      const len = Number(line);
      if (len === -1) return { value: null, next: after };
      if (buf.length < after + len + 2) return null;
      return { value: buf.toString('utf8', after, after + len), next: after + len + 2 };
    }
    case '*': {
      const n = Number(line);
      if (n === -1) return { value: null, next: after };
      const items: Reply[] = [];
      let cur = after;
      for (let i = 0; i < n; i++) {
        const item = parseReply(buf, cur);
        if (!item) return null;
        items.push(item.value);
        cur = item.next;
      }
      return { value: items, next: cur };
    }
    default:
      return { value: new Error('Unexpected Redis reply'), next: after };
  }
}
