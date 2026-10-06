import { RespClient } from './resp-client';
import type { RateLimitInput, RateLimitResult, RateLimiter } from './types';

/**
 * Atomic token bucket. Runs as one Lua script, so concurrent requests (from any number of API
 * instances) are serialised by Redis. Time comes from Redis (`TIME`), never from the app server,
 * so clock skew between instances cannot grant or deny tokens.
 *
 * KEYS[1] bucket hash {tokens, ts(us)}; ARGV: capacity, refillRate(tokens/s), cost
 * Returns {allowed(0/1), remaining(floor), retryAfterSeconds}
 * The key expires after one full refill period (+1s): an idle bucket equals a full one, so dropping it is lossless.
 */
export const TOKEN_BUCKET_LUA = `
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000000 + tonumber(t[2])
local data = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil or ts == nil then
  tokens = capacity
  ts = now
end
local elapsed = math.max(0, now - ts) / 1000000
tokens = math.min(capacity, tokens + elapsed * rate)
local allowed = 0
local retry = 0
if cost > capacity then
  retry = 2147483647
elseif tokens >= cost then
  tokens = tokens - cost
  allowed = 1
else
  retry = math.max(1, math.ceil((cost - tokens) / rate))
end
redis.call('HSET', KEYS[1], 'tokens', string.format('%.6f', tokens), 'ts', string.format('%d', now))
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / rate * 1000) + 1000)
return {allowed, math.floor(tokens), retry}
`;

export class RedisTokenBucketRateLimiter implements RateLimiter {
  readonly name = 'redis' as const;
  private readonly client: RespClient;
  private sha: string | null = null;

  constructor(url: string, opts: { commandTimeoutMs?: number; connectTimeoutMs?: number } = {}) {
    this.client = new RespClient({ url, ...opts });
  }

  async consume(input: RateLimitInput): Promise<RateLimitResult> {
    const { capacity, refillRate } = input.policy;
    const args = [input.key, capacity, refillRate, input.cost ?? 1];
    const reply = await this.run(args);
    if (!Array.isArray(reply) || reply.length !== 3) throw new Error('Unexpected rate limiter reply');
    const [allowed, remaining, retry] = reply as number[];
    return { allowed: allowed === 1, remaining: remaining!, retryAfterSeconds: allowed === 1 ? 0 : retry! };
  }

  async reset(key: string): Promise<void> {
    await this.client.command('DEL', key);
  }

  async ping(): Promise<void> {
    const r = await this.client.command('PING');
    if (r !== 'PONG') throw new Error('Unexpected PING reply');
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  private async run(args: (string | number)[]) {
    if (!this.sha) {
      const loaded = await this.client.command('SCRIPT', 'LOAD', TOKEN_BUCKET_LUA);
      if (typeof loaded !== 'string') throw new Error('SCRIPT LOAD failed');
      this.sha = loaded;
    }
    try {
      return await this.client.command('EVALSHA', this.sha, 1, ...args);
    } catch (err) {
      // Redis restarted / script cache flushed: reload once, then retry.
      if (err instanceof Error && err.message.startsWith('NOSCRIPT')) {
        this.sha = null;
        const loaded = await this.client.command('SCRIPT', 'LOAD', TOKEN_BUCKET_LUA);
        if (typeof loaded !== 'string') throw new Error('SCRIPT LOAD failed');
        this.sha = loaded;
        return this.client.command('EVALSHA', this.sha, 1, ...args);
      }
      throw err;
    }
  }
}
