import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { RedisTokenBucketRateLimiter } from '../../src/rate-limit/redis';
import { RedisUnavailableError, RespClient } from '../../src/rate-limit/resp-client';

type Handler = (args: string[], socket: net.Socket) => string | null;

/** Parses RESP command arrays off the wire and answers each one with whatever the handler returns. */
function startFakeRedis(handler: Handler): Promise<{ server: net.Server; url: string; commands: string[][] }> {
  const commands: string[][] = [];
  const server = net.createServer((socket) => {
    let buf = '';
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        const parsed = readCommand(buf);
        if (!parsed) return;
        buf = buf.slice(parsed.consumed);
        commands.push(parsed.args);
        const reply = handler(parsed.args, socket);
        if (reply !== null) socket.write(reply);
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      resolve({ server, url: `redis://127.0.0.1:${port}`, commands });
    });
  });
}

function readCommand(buf: string): { args: string[]; consumed: number } | null {
  if (!buf.startsWith('*')) return null;
  const headerEnd = buf.indexOf('\r\n');
  if (headerEnd === -1) return null;
  const count = Number(buf.slice(1, headerEnd));
  const args: string[] = [];
  let pos = headerEnd + 2;
  for (let i = 0; i < count; i++) {
    const lenEnd = buf.indexOf('\r\n', pos);
    if (lenEnd === -1) return null;
    const len = Number(buf.slice(pos + 1, lenEnd));
    const start = lenEnd + 2;
    if (buf.length < start + len + 2) return null;
    args.push(buf.slice(start, start + len));
    pos = start + len + 2;
  }
  return { args, consumed: pos };
}

const servers: net.Server[] = [];
const clients: { close(): Promise<void> }[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})));
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});

async function fake(handler: Handler) {
  const f = await startFakeRedis(handler);
  servers.push(f.server);
  return f;
}

function track<T extends { close(): Promise<void> }>(c: T): T {
  clients.push(c);
  return c;
}

describe('RespClient', () => {
  it('sends commands and parses the replies', async () => {
    const f = await fake((args) => (args[0] === 'PING' ? '+PONG\r\n' : args[0] === 'GET' ? '$3\r\nabc\r\n' : ':7\r\n'));
    const client = track(new RespClient({ url: f.url }));
    expect(await client.command('PING')).toBe('PONG');
    expect(await client.command('GET', 'k')).toBe('abc');
    expect(await client.command('INCR', 'n')).toBe(7);
  });

  it('rejects when the server answers with an error reply', async () => {
    const f = await fake(() => '-ERR nope\r\n');
    const client = track(new RespClient({ url: f.url }));
    await expect(client.command('FOO')).rejects.toThrow('ERR nope');
  });

  it('authenticates with a password and selects the database before the first command', async () => {
    const f = await fake((args) => (args[0] === 'PING' ? '+PONG\r\n' : '+OK\r\n'));
    const client = track(new RespClient({ url: f.url.replace('redis://', 'redis://:s%40cret@') + '/3' }));
    await client.command('PING');
    expect(f.commands.slice(0, 3)).toEqual([['AUTH', 's@cret'], ['SELECT', '3'], ['PING']]);
  });

  it('sends the username with AUTH when the url carries one', async () => {
    const f = await fake((args) => (args[0] === 'PING' ? '+PONG\r\n' : '+OK\r\n'));
    const client = track(new RespClient({ url: f.url.replace('redis://', 'redis://app:pw@') }));
    await client.command('PING');
    expect(f.commands[0]).toEqual(['AUTH', 'app', 'pw']);
  });

  it('fails the connection when authentication is rejected', async () => {
    const f = await fake(() => '-WRONGPASS invalid\r\n');
    const client = track(new RespClient({ url: f.url.replace('redis://', 'redis://:bad@') }));
    await expect(client.command('PING')).rejects.toBeInstanceOf(RedisUnavailableError);
  });

  it('rejects with RedisUnavailableError when nothing is listening', async () => {
    const f = await fake(() => '+OK\r\n');
    const url = f.url;
    await new Promise<void>((r) => f.server.close(() => r()));
    const client = track(new RespClient({ url, connectTimeoutMs: 300 }));
    await expect(client.command('PING')).rejects.toBeInstanceOf(RedisUnavailableError);
  });

  it('times out a command that gets no reply and reconnects for the next one', async () => {
    let silent = true;
    const f = await fake((args) => {
      if (args[0] === 'SLOW' && silent) return null;
      return '+PONG\r\n';
    });
    const client = track(new RespClient({ url: f.url, commandTimeoutMs: 80 }));
    await expect(client.command('SLOW')).rejects.toThrow('timed out');
    silent = false;
    expect(await client.command('PING')).toBe('PONG');
  });

  it('rejects pending commands when the server closes the connection', async () => {
    const f = await fake((_args, socket) => {
      socket.destroy();
      return null;
    });
    const client = track(new RespClient({ url: f.url, commandTimeoutMs: 500 }));
    await expect(client.command('PING')).rejects.toBeInstanceOf(RedisUnavailableError);
  });

  it('close is safe to call twice and when never connected', async () => {
    const f = await fake(() => '+PONG\r\n');
    const client = new RespClient({ url: f.url });
    await client.close();
    await client.command('PING');
    await client.close();
    await expect(client.close()).resolves.toBeUndefined();
  });
});

describe('RedisTokenBucketRateLimiter', () => {
  const policy = { capacity: 5, refillRate: 1 };

  it('loads the script once and maps an allowed reply', async () => {
    const f = await fake((args) => {
      if (args[0] === 'SCRIPT') return '$4\r\nsha1\r\n';
      if (args[0] === 'EVALSHA') return '*3\r\n:1\r\n:4\r\n:0\r\n';
      return '+OK\r\n';
    });
    const limiter = track(new RedisTokenBucketRateLimiter(f.url));
    const first = await limiter.consume({ key: 'k', policy });
    const second = await limiter.consume({ key: 'k', policy, cost: 2 });
    expect(first).toEqual({ allowed: true, remaining: 4, retryAfterSeconds: 0 });
    expect(second.allowed).toBe(true);
    expect(f.commands.filter((c) => c[0] === 'SCRIPT')).toHaveLength(1);
    expect(f.commands.filter((c) => c[0] === 'EVALSHA').at(-1)).toEqual(['EVALSHA', 'sha1', '1', 'k', '5', '1', '2']);
  });

  it('maps a rejected reply to retryAfterSeconds', async () => {
    const f = await fake((args) => (args[0] === 'SCRIPT' ? '$4\r\nsha1\r\n' : '*3\r\n:0\r\n:0\r\n:3\r\n'));
    const limiter = track(new RedisTokenBucketRateLimiter(f.url));
    expect(await limiter.consume({ key: 'k', policy })).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 3 });
  });

  it('reloads the script once after NOSCRIPT and retries', async () => {
    let evals = 0;
    const f = await fake((args) => {
      if (args[0] === 'SCRIPT') return '$4\r\nsha2\r\n';
      if (args[0] === 'EVALSHA') {
        evals += 1;
        return evals === 1 ? '-NOSCRIPT No matching script\r\n' : '*3\r\n:1\r\n:2\r\n:0\r\n';
      }
      return '+OK\r\n';
    });
    const limiter = track(new RedisTokenBucketRateLimiter(f.url));
    expect((await limiter.consume({ key: 'k', policy })).allowed).toBe(true);
    expect(f.commands.filter((c) => c[0] === 'SCRIPT')).toHaveLength(2);
  });

  it('propagates other script errors', async () => {
    const f = await fake((args) => (args[0] === 'SCRIPT' ? '$4\r\nsha1\r\n' : '-ERR busy\r\n'));
    const limiter = track(new RedisTokenBucketRateLimiter(f.url));
    await expect(limiter.consume({ key: 'k', policy })).rejects.toThrow('ERR busy');
  });

  it('fails when SCRIPT LOAD does not return a sha or the reply shape is wrong', async () => {
    const noSha = await fake(() => ':1\r\n');
    const a = track(new RedisTokenBucketRateLimiter(noSha.url));
    await expect(a.consume({ key: 'k', policy })).rejects.toThrow('SCRIPT LOAD failed');

    const badShape = await fake((args) => (args[0] === 'SCRIPT' ? '$4\r\nsha1\r\n' : '*1\r\n:1\r\n'));
    const b = track(new RedisTokenBucketRateLimiter(badShape.url));
    await expect(b.consume({ key: 'k', policy })).rejects.toThrow('Unexpected rate limiter reply');
  });

  it('fails when the reload after NOSCRIPT also returns no sha', async () => {
    let scripts = 0;
    const f = await fake((args) => {
      if (args[0] === 'SCRIPT') {
        scripts += 1;
        return scripts === 1 ? '$4\r\nsha1\r\n' : ':0\r\n';
      }
      return '-NOSCRIPT gone\r\n';
    });
    const limiter = track(new RedisTokenBucketRateLimiter(f.url));
    await expect(limiter.consume({ key: 'k', policy })).rejects.toThrow('SCRIPT LOAD failed');
  });

  it('reset deletes the key and ping checks for PONG', async () => {
    let pong = true;
    const f = await fake((args) => {
      if (args[0] === 'PING') return pong ? '+PONG\r\n' : '+NOPE\r\n';
      return ':1\r\n';
    });
    const limiter = track(new RedisTokenBucketRateLimiter(f.url));
    await limiter.reset('bucket:1');
    expect(f.commands).toContainEqual(['DEL', 'bucket:1']);
    await expect(limiter.ping()).resolves.toBeUndefined();
    pong = false;
    await expect(limiter.ping()).rejects.toThrow('Unexpected PING reply');
  });
});
