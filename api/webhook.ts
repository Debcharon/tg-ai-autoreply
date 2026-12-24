// Vercel 部署入口：POST /api/webhook
import { webhookCallback } from "grammy";
import { createBot } from "../src/bot.js";
import { config } from "../src/config.js";

// 没有密钥时任何人都能伪造消息，所以直接拒绝启动
if (!config.webhookSecret) throw new Error("缺少 WEBHOOK_SECRET");

const bot = createBot();

const handle = webhookCallback(bot, "std/http", {
  secretToken: config.webhookSecret,
  // AI 回复可能要几秒到几十秒；超时前仍会正常返回 200，避免 Telegram 重发
  timeoutMilliseconds: 55_000,
  onTimeout: "return",
});

export async function POST(req: Request): Promise<Response> {
  return handle(req);
}

export function GET(): Response {
  return new Response("ok");
}
