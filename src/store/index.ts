import type { Store } from "./types.js";
import { MemoryStore } from "./memory.js";

export type { Store } from "./types.js";

/**
 * 存储选择（STORE 环境变量）：
 *   sqlite   —— 单台服务器推荐，数据存在 SQLITE_PATH（默认 ./data/bot.db）
 *   mysql    —— DATABASE_URL=mysql://user:pass@host:3306/dbname（MariaDB 也行）
 *   postgres —— DATABASE_URL=postgres://user:pass@host:5432/dbname
 *   upstash  —— Vercel 等 serverless 用
 *   memory   —— 不持久化，仅测试
 * 不填时自动判断：有 Upstash 变量用 upstash；DATABASE_URL 是 mysql/postgres 就用对应的；
 * 在 Vercel 上用 memory；其余情况用 sqlite。
 */
function upstashEnv() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : undefined;
}

function detect(): string {
  const s = process.env.STORE?.trim().toLowerCase();
  if (s) return s;
  const url = process.env.DATABASE_URL ?? "";
  if (upstashEnv()) return "upstash";
  if (/^(mysql|mariadb)/.test(url)) return "mysql";
  if (/^postgres/.test(url)) return "postgres";
  if (process.env.VERCEL) return "memory";
  return "sqlite";
}

async function create(): Promise<Store> {
  const kind = detect();
  const dbUrl = (process.env.DATABASE_URL ?? "").replace(/^mariadb:/, "mysql:");
  switch (kind) {
    case "memory":
      console.warn("[store] 使用内存存储（重启后聊天记录会丢失）");
      return new MemoryStore();
    case "upstash": {
      const e = upstashEnv();
      if (!e) throw new Error("STORE=upstash 需要 UPSTASH_REDIS_REST_URL 和 UPSTASH_REDIS_REST_TOKEN");
      const { UpstashStore } = await import("./upstash.js");
      console.log("[store] Upstash Redis");
      return new UpstashStore(e.url, e.token);
    }
    case "sqlite": {
      const { SqlStore, sqliteDriver } = await import("./sql.js");
      const file = process.env.SQLITE_PATH || "./data/bot.db";
      console.log(`[store] SQLite: ${file}`);
      return new SqlStore(await sqliteDriver(file));
    }
    case "mysql": {
      if (!dbUrl) throw new Error("STORE=mysql 需要 DATABASE_URL");
      const { SqlStore, mysqlDriver } = await import("./sql.js");
      console.log("[store] MySQL");
      return new SqlStore(await mysqlDriver(dbUrl));
    }
    case "postgres":
    case "postgresql": {
      if (!dbUrl) throw new Error("STORE=postgres 需要 DATABASE_URL");
      const { SqlStore, postgresDriver } = await import("./sql.js");
      console.log("[store] PostgreSQL");
      return new SqlStore(await postgresDriver(dbUrl));
    }
    default:
      throw new Error(`未知的 STORE: ${kind}（可选 sqlite / mysql / postgres / upstash / memory）`);
  }
}

let instance: Promise<Store> | undefined;
const get = () => (instance ??= create());

/** 懒加载：第一次用到时才连接数据库 */
export const store: Store = {
  get: async (k) => (await get()).get(k),
  set: async (k, v, ttl) => (await get()).set(k, v, ttl),
  del: async (k) => (await get()).del(k),
  setIfAbsent: async (k, ttl) => (await get()).setIfAbsent(k, ttl),
};

/** 启动时调用，提前连接数据库，配置错误能立刻发现 */
export const initStore = async () => {
  await (await get()).get("__ping__");
};
