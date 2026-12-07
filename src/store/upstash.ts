import { Redis } from "@upstash/redis";
import type { Store } from "./types.js";

export class UpstashStore implements Store {
  private redis: Redis;
  constructor(url: string, token: string, private prefix = "tgbot:") {
    this.redis = new Redis({ url, token });
  }
  async get<T>(key: string) {
    return (await this.redis.get<T>(this.prefix + key)) ?? null;
  }
  async set<T>(key: string, v: T, ttl?: number) {
    if (ttl) await this.redis.set(this.prefix + key, v, { ex: ttl });
    else await this.redis.set(this.prefix + key, v);
  }
  async del(key: string) {
    await this.redis.del(this.prefix + key);
  }
  async setIfAbsent(key: string, ttl: number) {
    return (await this.redis.set(this.prefix + key, 1, { nx: true, ex: ttl })) === "OK";
  }
}
