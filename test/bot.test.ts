// 用假的 Telegram API 和假的 OpenAI 兼容接口跑真实的 bot 逻辑
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, beforeEach, test } from "node:test";

const OWNER = 9;
const STRANGER = 666;

let onGenerate: (userText: string) => Promise<void> | void = () => {};
let aiCalls = 0;
const ai = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", async () => {
    aiCalls++;
    await onGenerate(JSON.parse(body).messages.at(-1).content);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "AI回复" } }] }));
  });
});
await new Promise<void>((r) => ai.listen(0, "127.0.0.1", r));
after(() => {
  ai.closeAllConnections();
  ai.close();
});

Object.assign(process.env, {
  STORE: "memory",
  BOT_TOKEN: "1:test",
  BOT_INFO: JSON.stringify({ id: 1, is_bot: true, first_name: "bot", username: "test_bot" }),
  WEBHOOK_SECRET: "",
  OWNER_ID: String(OWNER),
  AI_PROVIDER: "openai",
  OPENAI_API_KEY: "test",
  OPENAI_BASE_URL: `http://127.0.0.1:${(ai.address() as AddressInfo).port}`,
  OWNER_TAKEOVER_MINUTES: "30",
  MAX_MESSAGE_AGE_MINUTES: "5",
  EXCLUDE_CHATS: "",
  ONLY_CHATS: "",
});

const { createBot } = await import("../src/bot.js");
const { config } = await import("../src/config.js");
const { store } = await import("../src/store/index.js");

let sent: { chat: number; text: string }[] = [];
const bot = createBot();
bot.api.config.use(async (_prev, method, payload: any) => {
  if (method === "getBusinessConnection") {
    const ownerId = payload.business_connection_id === "stranger" ? STRANGER : OWNER;
    return { ok: true, result: connection(payload.business_connection_id, ownerId) } as any;
  }
  if (method === "sendMessage") sent.push({ chat: payload.chat_id, text: payload.text });
  return { ok: true, result: true } as any;
});

let seq = 1;
let chat = 1000;
const nowSec = () => Math.floor(Date.now() / 1000);

function connection(id: string, ownerId: number) {
  return {
    id,
    user: { id: ownerId, is_bot: false, first_name: "o" },
    user_chat_id: ownerId,
    date: 1,
    is_enabled: true,
    rights: { can_reply: true },
  };
}
function message(chatId: number, from: number, text: string, opts: { conn?: string; date?: number } = {}) {
  return {
    update_id: seq++,
    business_message: {
      message_id: seq++,
      date: opts.date ?? nowSec(),
      business_connection_id: opts.conn ?? "mine",
      chat: { id: chatId, type: "private", first_name: "c" },
      from: { id: from, is_bot: false, first_name: "c" },
      text,
    },
  } as any;
}
function command(from: number, text: string) {
  return {
    update_id: seq++,
    message: {
      message_id: seq++,
      date: nowSec(),
      chat: { id: from, type: "private", first_name: "x" },
      from: { id: from, is_bot: false, first_name: "x" },
      text,
      entities: [{ type: "bot_command", offset: 0, length: text.length }],
    },
  } as any;
}

/** 当前聊天的历史，写成「角色:文字」方便比较 */
async function history() {
  const list = (await store.get<{ role: string; text: string }[]>(`hist:mine:${chat}`)) ?? [];
  return list.map((t) => `${t.role}:${t.text}`);
}

beforeEach(async () => {
  sent = [];
  aiCalls = 0;
  onGenerate = () => {};
  chat++; // 每个测试用新的聊天，互不影响
  config.ownerIds = [String(OWNER)];
  config.ownerTakeoverMinutes = 30;
  await store.del(`off:${OWNER}`);
});

test("主人的私聊会自动回复", async () => {
  await bot.handleUpdate(message(chat, chat, "你好"));
  assert.deepEqual(sent, [{ chat, text: "AI回复" }]);
});

test("陌生人连接机器人后不会得到任何回复，也不消耗 AI", async () => {
  await bot.handleUpdate({ update_id: seq++, business_connection: connection("stranger", STRANGER) } as any);
  await bot.handleUpdate(message(chat, chat, "你好", { conn: "stranger" }));
  await bot.handleUpdate(command(STRANGER, "/start"));
  assert.deepEqual(sent, []);
  assert.equal(aiCalls, 0);
  assert.equal(await store.get(`hist:stranger:${chat}`), null);
});

test("没有设置 OWNER_ID 时不回复，但 /start 会告诉对方 ID", async () => {
  config.ownerIds = [];
  await bot.handleUpdate(message(chat, chat, "你好"));
  assert.equal(sent.length, 0);
  await bot.handleUpdate(command(OWNER, "/start"));
  assert.match(sent.map((s) => s.text).join(), new RegExp(`ID：${OWNER}\\b`));
});

test("OWNER_ID 填用户名时启动报错", () => {
  config.ownerIds = ["someone"];
  assert.throws(() => createBot(), /OWNER_ID/);
});

test("存储里没有连接记录时 /off 和 /on 依然有效", async () => {
  await bot.handleUpdate(command(OWNER, "/off"));
  await bot.handleUpdate(message(chat, chat, "在吗"));
  assert.equal(aiCalls, 0);
  await bot.handleUpdate(command(OWNER, "/on"));
  await bot.handleUpdate(message(chat, chat, "在吗"));
  assert.equal(aiCalls, 1);
});

test("陌生人不能用 /off 关闭机器人", async () => {
  await bot.handleUpdate(command(STRANGER, "/off"));
  await bot.handleUpdate(message(chat, chat, "在吗"));
  assert.equal(aiCalls, 1);
});

for (const minutes of [30, 0]) {
  test(`生成期间主人亲自回复，AI 不再发出（暂停 ${minutes} 分钟）`, async () => {
    config.ownerTakeoverMinutes = minutes;
    onGenerate = () => bot.handleUpdate(message(chat, OWNER, "我来说"));
    await bot.handleUpdate(message(chat, chat, "问题"));
    assert.equal(aiCalls, 1);
    assert.deepEqual(sent, []);
    assert.deepEqual(await history(), ["user:问题", "assistant:我来说"]);
  });
}

test("主人的回复先被处理时，历史仍按消息先后保存", async () => {
  config.ownerTakeoverMinutes = 0;
  let queued!: Promise<void>;
  onGenerate = async (text) => {
    if (text !== "A") return;
    queued = bot.handleUpdate(message(chat, chat, "B")); // 排在 A 后面
    await bot.handleUpdate(message(chat, OWNER, "C"));
  };
  await bot.handleUpdate(message(chat, chat, "A"));
  await queued;
  assert.deepEqual(sent, []);
  assert.deepEqual(await history(), ["user:A", "user:B", "assistant:C"]);
});

test("暂停设为 0 时，主人回复之后的新消息仍会自动回复", async () => {
  config.ownerTakeoverMinutes = 0;
  await bot.handleUpdate(message(chat, OWNER, "我来说"));
  await bot.handleUpdate(message(chat, chat, "新问题"));
  assert.equal(sent.length, 1);
});

test("生成期间发 /off，AI 不再发出", async () => {
  onGenerate = () => bot.handleUpdate(command(OWNER, "/off"));
  await bot.handleUpdate(message(chat, chat, "问题"));
  assert.deepEqual(sent.map((s) => s.chat), [OWNER]); // 只有 /off 的确认
});

test("旧消息只记入上下文，不回复", async () => {
  await bot.handleUpdate(message(chat, chat, "很久以前", { date: nowSec() - 20 * 3600 }));
  assert.equal(aiCalls, 0);
  assert.deepEqual(await store.get(`hist:mine:${chat}`), [{ role: "user", text: "很久以前" }]);
});

test("一个聊天在等 AI 时不影响其他聊天；同一聊天按顺序处理", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const seen: string[] = [];
  onGenerate = (text) => {
    seen.push(text);
    if (text === "慢") return gate;
  };
  const other = chat + 500_000;
  const slow = bot.handleUpdate(message(chat, chat, "慢"));
  const next = bot.handleUpdate(message(chat, chat, "第二条"));
  await bot.handleUpdate(message(other, other, "快"));
  assert.deepEqual(sent.map((s) => s.chat), [other]);
  assert.ok(!seen.includes("第二条"));
  release();
  await Promise.all([slow, next]);
  assert.deepEqual(sent.map((s) => s.chat), [other, chat, chat]);
  assert.equal(seen.at(-1), "第二条");
});

test("没有 WEBHOOK_SECRET 时 webhook 拒绝启动", async () => {
  await assert.rejects(import("../api/webhook.js"), /WEBHOOK_SECRET/);
});

test("webhook 拒绝密钥不对的请求", async () => {
  config.webhookSecret = "right";
  // 查询参数让模块重新加载一次（上一个测试里它加载失败了）
  const path = "../api/webhook.js?with-secret";
  const { POST } = await import(path);
  const res = await POST(
    new Request("http://localhost/api/webhook", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": "wrong" },
      body: JSON.stringify(message(chat, chat, "伪造")),
    }),
  );
  assert.equal(res.status, 401);
  assert.equal(aiCalls, 0);
});
