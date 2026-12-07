// 长轮询模式：本地开发（npm run dev）和自建服务器（npm start / Docker / systemd）都用它。
// 不需要公网地址和 HTTPS。
import { createBot } from "./bot.js";
import { ALLOWED_UPDATES } from "./updates.js";
import { config } from "./config.js";
import { initStore } from "./store/index.js";

await initStore(); // 数据库连不上就直接报错退出
const bot = createBot();

// 如果之前设置过 webhook，长轮询会冲突，先删掉
await bot.api.deleteWebhook();

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.once(sig, () => {
    console.log("正在停止…");
    bot.stop();
  });
}

console.log(`机器人已启动（长轮询），AI = ${config.provider}`);
await bot.start({ allowed_updates: [...ALLOWED_UPDATES] });
