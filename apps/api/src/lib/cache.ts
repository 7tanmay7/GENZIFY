import type { Redis } from "ioredis";

export interface CacheClient {
  getJson: <T>(key: string) => Promise<T | null>;
  setJson: (key: string, value: unknown, ttlSeconds: number) => Promise<void>;
  del: (...keys: string[]) => Promise<void>;
}

/**
 * Redis-backed JSON cache that degrades gracefully on cache outages
 * so read traffic falls back to PostgreSQL instead of failing requests.
 */
export function createRedisCache(redis: Redis): CacheClient {
  return {
    getJson: async <T>(key: string): Promise<T | null> => {
      try {
        if (redis.status === "wait") await redis.connect();
        const raw = await redis.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch {
        return null;
      }
    },
    setJson: async (key: string, value: unknown, ttlSeconds: number): Promise<void> => {
      try {
        if (redis.status === "wait") await redis.connect();
        await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
      } catch {
        // Cache write failure must not break user requests.
      }
    },
    del: async (...keys: string[]): Promise<void> => {
      if (keys.length === 0) return;
      try {
        if (redis.status === "wait") await redis.connect();
        await redis.del(...keys);
      } catch {
        // Ignored on outage.
      }
    }
  };
}

export function createNoopCache(): CacheClient {
  return {
    getJson: async () => null,
    setJson: async () => {},
    del: async () => {}
  };
}
