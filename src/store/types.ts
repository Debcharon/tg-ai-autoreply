export interface Store {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  /** 仅当 key 不存在时写入，返回是否写入成功（用于去重） */
  setIfAbsent(key: string, ttlSeconds: number): Promise<boolean>;
}

export const now = () => Date.now();
export const expAt = (ttl?: number) => (ttl ? now() + ttl * 1000 : null);
