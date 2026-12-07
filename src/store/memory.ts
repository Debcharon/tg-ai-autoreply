import { expAt, now, type Store } from "./types.js";

export class MemoryStore implements Store {
  private data = new Map<string, { v: unknown; exp: number | null }>();

  private alive(key: string) {
    const e = this.data.get(key);
    if (e?.exp && e.exp < now()) {
      this.data.delete(key);
      return undefined;
    }
    return e;
  }
  async get<T>(key: string) {
    return (this.alive(key)?.v as T) ?? null;
  }
  async set<T>(key: string, v: T, ttl?: number) {
    this.data.set(key, { v, exp: expAt(ttl) });
  }
  async del(key: string) {
    this.data.delete(key);
  }
  async setIfAbsent(key: string, ttl: number) {
    if (this.alive(key)) return false;
    await this.set(key, 1, ttl);
    return true;
  }
}
