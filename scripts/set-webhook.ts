// 用法：npm run set-webhook -- https://你的项目.vercel.app
import { Bot } from "grammy";
import { ALLOWED_UPDATES } from "../src/updates.js";

const base = process.argv[2]?.replace(/\/$/, "");
const token = process.env.BOT_TOKEN;
const secret = process.env.WEBHOOK_SECRET?.trim();
if (!base || !token || !secret) {
  console.error("用法：BOT_TOKEN=... WEBHOOK_SECRET=... npm run set-webhook -- https://你的项目.vercel.app");
  process.exit(1);
}
const bot = new Bot(token);
await bot.api.setWebhook(`${base}/api/webhook`, {
  allowed_updates: [...ALLOWED_UPDATES],
  secret_token: secret,
  drop_pending_updates: true,
});
console.log("已设置：", await bot.api.getWebhookInfo());
