import { expAt, now, type Store } from "./types.js";

/**
 * SQLite / MySQL / PostgreSQL 共用的实现：一张键值表 bot_kv(k, v, exp)。
 * 表会自动创建，不需要手动建表。过期数据读取时忽略，并定期清理。
 * SQL 里统一写 ? 占位符，PostgreSQL 驱动会自动转换成 $1 $2。
 */
export interface Driver {
  init(): Promise<void>;
  query<R = any>(sql: string, params: unknown[]): Promise<R[]>;
  /** 执行写操作，返回受影响行数 */
  exec(sql: string, params: unknown[]): Promise<number>;
  upsertSql: string; // 参数 (k, v, exp)
  insertIgnoreSql: string; // 参数 (k, v, exp)
}

export class SqlStore implements Store {
  private ready: Promise<void>;
  private lastCleanup = 0;

  constructor(private d: Driver) {
    this.ready = d.init();
  }

  private async cleanup() {
    if (now() - this.lastCleanup < 10 * 60 * 1000) return;
    this.lastCleanup = now();
    await this.d.exec("DELETE FROM bot_kv WHERE exp IS NOT NULL AND exp < ?", [now()]);
  }

  async get<T>(key: string) {
    await this.ready;
    const rows = await this.d.query<{ v: string; exp: number | string | null }>(
      "SELECT v, exp FROM bot_kv WHERE k = ?",
      [key],
    );
    const r = rows[0];
    if (!r || (r.exp !== null && Number(r.exp) < now())) return null;
    return JSON.parse(r.v) as T;
  }

  async set<T>(key: string, v: T, ttl?: number) {
    await this.ready;
    await this.d.exec(this.d.upsertSql, [key, JSON.stringify(v), expAt(ttl)]);
    this.cleanup().catch(() => {});
  }

  async del(key: string) {
    await this.ready;
    await this.d.exec("DELETE FROM bot_kv WHERE k = ?", [key]);
  }

  async setIfAbsent(key: string, ttl: number) {
    await this.ready;
    // 先删掉已过期的同名 key，再尝试插入
    await this.d.exec("DELETE FROM bot_kv WHERE k = ? AND exp IS NOT NULL AND exp < ?", [key, now()]);
    return (await this.d.exec(this.d.insertIgnoreSql, [key, "1", expAt(ttl)])) > 0;
  }
}

// ---------- SQLite（Node 内置 node:sqlite，最低 22.13，推荐 26 LTS，不用装数据库）----------
export async function sqliteDriver(file: string): Promise<Driver> {
  const { mkdirSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  return {
    async init() {
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("CREATE TABLE IF NOT EXISTS bot_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, exp INTEGER)");
    },
    async query(sql, params) {
      return db.prepare(sql).all(...(params as any[])) as any[];
    },
    async exec(sql, params) {
      return Number(db.prepare(sql).run(...(params as any[])).changes);
    },
    upsertSql:
      "INSERT INTO bot_kv (k, v, exp) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, exp = excluded.exp",
    insertIgnoreSql: "INSERT INTO bot_kv (k, v, exp) VALUES (?, ?, ?) ON CONFLICT(k) DO NOTHING",
  };
}

// ---------- MySQL / MariaDB ----------
export async function mysqlDriver(url: string): Promise<Driver> {
  const mysql = await import("mysql2/promise");
  const pool = mysql.createPool({ uri: url, connectionLimit: 5, charset: "utf8mb4" });
  return {
    async init() {
      await pool.query(
        "CREATE TABLE IF NOT EXISTS bot_kv (k VARCHAR(191) PRIMARY KEY, v MEDIUMTEXT NOT NULL, exp BIGINT NULL) DEFAULT CHARSET=utf8mb4",
      );
    },
    async query(sql, params) {
      const [rows] = await pool.query(sql, params);
      return rows as any[];
    },
    async exec(sql, params) {
      const [res] = await pool.query(sql, params);
      return (res as any).affectedRows ?? 0;
    },
    upsertSql: "INSERT INTO bot_kv (k, v, exp) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), exp = VALUES(exp)",
    insertIgnoreSql: "INSERT IGNORE INTO bot_kv (k, v, exp) VALUES (?, ?, ?)",
  };
}

// ---------- PostgreSQL ----------
export async function postgresDriver(url: string): Promise<Driver> {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  const toPg = (sql: string) => {
    let i = 0;
    return sql.replace(/\?/g, () => `$${++i}`);
  };
  return {
    async init() {
      await pool.query("CREATE TABLE IF NOT EXISTS bot_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, exp BIGINT)");
    },
    async query(sql, params) {
      return (await pool.query(toPg(sql), params as any[])).rows;
    },
    async exec(sql, params) {
      return (await pool.query(toPg(sql), params as any[])).rowCount ?? 0;
    },
    upsertSql:
      "INSERT INTO bot_kv (k, v, exp) VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, exp = EXCLUDED.exp",
    insertIgnoreSql: "INSERT INTO bot_kv (k, v, exp) VALUES (?, ?, ?) ON CONFLICT (k) DO NOTHING",
  };
}
