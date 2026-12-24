// 长轮询模式：本地开发（npm run dev）和自建服务器（npm start / Docker / systemd）都用它。
// 不需要公网地址和 HTTPS。
import { run } from "@grammyjs/runner";
import { createBot } from "./bot.js";
import { ALLOWED_UPDATES } from "./updates.js";
import { config } from "./config.js";
import { initStore } from "./store/index.js";

await initStore(); // 数据库连不上就直接报错退出
const bot = createBot();

// 如果之前设置过 webhook，长轮询会冲突，先删掉
await bot.api.deleteWebhook();

console.log(`机器人已启动（长轮询），AI = ${config.provider}`);
// 并发处理：一个聊天在等 AI 时，不影响其他聊天，也不影响你亲自接管
const runner = run(bot, { runner: { fetch: { allowed_updates: [...ALLOWED_UPDATES] } } });

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.once(sig, async () => {
    console.log("正在停止…");
    // 最多等 8 秒让正在生成的回复发完（docker stop 默认 10 秒后强制结束）
    setTimeout(() => process.exit(0), 8000);
    await runner.stop();
    while (runner.size() > 0) await new Promise((r) => setTimeout(r, 100));
    process.exit(0);
  });
}

await runner.task(); // token 无效或 409 冲突时会抛错退出
