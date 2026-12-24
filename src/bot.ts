import { sequentialize } from "@grammyjs/runner";
import { Bot, type Context } from "grammy";
import type { BusinessConnection, Message, MessageEntity } from "grammy/types";
import { config } from "./config.js";
import { generateReply, type ChatTurn, type GenerateResult, type Source } from "./ai/index.js";
import { store } from "./store/index.js";

const DAY = 24 * 60 * 60;

interface ConnInfo {
  ownerId: number;
  ownerChatId: number;
  enabled: boolean;
  canReply: boolean;
}

// ---------- 存储小工具 ----------

const keys = {
  conn: (id: string) => `conn:${id}`,
  history: (connId: string, chatId: number) => `hist:${connId}:${chatId}`,
  pause: (connId: string, chatId: number) => `pause:${connId}:${chatId}`,
  globalOff: (ownerId: number) => `off:${ownerId}`,
  ownerReply: (connId: string, chatId: number) => `ownerreply:${connId}:${chatId}`,
  update: (id: number) => `upd:${id}`,
};

function toConnInfo(c: BusinessConnection): ConnInfo {
  return {
    ownerId: c.user.id,
    ownerChatId: c.user_chat_id,
    enabled: c.is_enabled,
    canReply: c.rights?.can_reply === true,
  };
}

async function getConn(ctx: Context, connId: string): Promise<ConnInfo> {
  const cached = await store.get<ConnInfo>(keys.conn(connId));
  if (cached) return cached;
  // 冷启动或内存存储丢失时，直接向 Telegram 查询
  const info = toConnInfo(await ctx.api.getBusinessConnection(connId));
  await store.set(keys.conn(connId), info, 30 * DAY);
  return info;
}

// 同一聊天的历史是「读出 → 追加 → 写回」，并发时要排队，否则会互相覆盖
const historyLocks = new Map<string, Promise<unknown>>();

/** 历史里的一条；主人亲自发的会带上 message_id，用来判断先后 */
type StoredTurn = ChatTurn & { ownerMessageId?: number };

/** beforeId：对方消息的 message_id，会插到主人在它之后发的回复前面 */
function appendHistory(connId: string, chatId: number, turn: StoredTurn, beforeId?: number): Promise<StoredTurn[]> {
  const key = keys.history(connId, chatId);
  const prev = historyLocks.get(key) ?? Promise.resolve();
  const task = prev.catch(() => {}).then(() => writeHistory(key, turn, beforeId));
  historyLocks.set(key, task);
  const release = () => {
    if (historyLocks.get(key) === task) historyLocks.delete(key);
  };
  task.then(release, release);
  return task;
}

async function writeHistory(key: string, turn: StoredTurn, beforeId = Infinity) {
  const list = (await store.get<StoredTurn[]>(key)) ?? [];
  // 主人的消息不排队，可能比更早的对方消息先记录
  const i = list.findIndex((t) => (t.ownerMessageId ?? 0) > beforeId);
  list.splice(i < 0 ? list.length : i, 0, turn);
  await store.set(key, list.slice(-config.historyLimit), 7 * DAY);
  return list.slice(-config.historyLimit);
}

/** 把一条消息转成给 AI 看的文字；非文字消息用占位描述 */
function messageText(m: Message): string | undefined {
  if (m.text) return m.text;
  const cap = m.caption ? `：${m.caption}` : "";
  if (m.photo) return `[图片${cap}]`;
  if (m.sticker) return `[贴纸 ${m.sticker.emoji ?? ""}]`;
  if (m.voice) return "[语音消息]";
  if (m.video || m.video_note) return `[视频${cap}]`;
  if (m.document) return `[文件 ${m.document.file_name ?? ""}${cap}]`;
  if (m.location) return "[位置]";
  return undefined;
}

function isExcluded(chat: Message["chat"]): boolean {
  const ids = [String(chat.id), ("username" in chat && chat.username?.toLowerCase()) || ""].filter(Boolean);
  if (config.onlyChats.length && !ids.some((i) => config.onlyChats.includes(i))) return true;
  return ids.some((i) => config.excludeChats.includes(i));
}

const isOwner = (userId?: number) => userId !== undefined && config.ownerIds.includes(String(userId));

function isStale(msg: Message): boolean {
  return config.maxMessageAgeMinutes > 0 && Date.now() / 1000 - msg.date > config.maxMessageAgeMinutes * 60;
}

/** 主人是否已关闭自动回复、暂停了这个聊天，或已经亲自回复了这条消息 */
async function ownerBlocks(connId: string, ownerId: number, msg: Message): Promise<boolean> {
  if (await store.get(keys.globalOff(ownerId))) return true;
  if (await store.get(keys.pause(connId, msg.chat.id))) return true;
  // 同一聊天里 message_id 递增，比它大说明主人是在这条消息之后回复的
  const repliedAt = await store.get<number>(keys.ownerReply(connId, msg.chat.id));
  return repliedAt !== null && repliedAt > msg.message_id;
}

/**
 * 同一聊天里对方的消息按顺序处理；主人的消息单独排队，
 * 这样 AI 还在生成时主人的回复也能立刻生效。
 */
function queueKey(ctx: Context): string | undefined {
  const m = ctx.businessMessage;
  if (m) {
    const side = m.from?.id === m.chat.id ? "peer" : "owner";
    return `${side}:${m.business_connection_id}:${m.chat.id}`;
  }
  const userId = ctx.businessConnection?.user.id ?? ctx.from?.id;
  return userId === undefined ? undefined : `user:${userId}`;
}

// ---------- 机器人 ----------

export function createBot(token = config.botToken) {
  if (!token) throw new Error("缺少 BOT_TOKEN");
  const badId = config.ownerIds.find((id) => !/^\d+$/.test(id));
  if (badId) throw new Error(`OWNER_ID 必须是数字 ID，不能是用户名：${badId}`);
  if (!config.ownerIds.length)
    console.warn("[bot] 没有设置 OWNER_ID，不会自动回复任何消息。给机器人发 /start 可以查到你的 ID。");
  const bot = new Bot(token, process.env.BOT_INFO ? { botInfo: JSON.parse(process.env.BOT_INFO) } : undefined);

  bot.use(sequentialize(queueKey));

  // 去重：Telegram 在 webhook 超时后会重发同一个 update
  bot.use(async (ctx, next) => {
    if (await store.setIfAbsent(keys.update(ctx.update.update_id), DAY)) await next();
  });

  // 1) 你在 Telegram 设置里连接/断开/修改机器人权限时
  bot.on("business_connection", async (ctx) => {
    const c = ctx.businessConnection;
    if (!isOwner(c.user.id)) {
      console.warn(`[bot] 忽略非主人账号的连接：${c.user.id}`);
      return;
    }
    const info = toConnInfo(c);
    await store.set(keys.conn(c.id), info, 30 * DAY);

    const note = !info.enabled
      ? "已断开连接，自动回复停止。"
      : info.canReply
        ? `已连接 ✅ 现在会用 ${config.provider} 自动回复你的私聊。\n\n在这里发 /off 暂停全部自动回复，/on 恢复，/status 查看状态。`
        : "已连接，但没有给机器人「回复消息」的权限，请在 设置 → Telegram Business → 聊天机器人 里打开。";
    await ctx.api.sendMessage(info.ownerChatId, note).catch(() => {});
  });

  // 2) 你的私聊里来了新消息（包括你自己发的）
  bot.on("business_message", async (ctx) => {
    const msg = ctx.businessMessage;
    const connId = msg.business_connection_id;
    if (!connId) return;
    const chatId = msg.chat.id;
    const conn = await getConn(ctx, connId);
    if (!isOwner(conn.ownerId)) return; // 别人把机器人连到了自己的账号
    const text = messageText(msg);

    // 机器人自己代发的消息：已经记录过了
    if (msg.sender_business_bot) return;

    // 你本人手动回复：记进历史，并让机器人在这个聊天里暂停一段时间
    if (msg.from?.id === conn.ownerId) {
      await store.set(keys.ownerReply(connId, chatId), msg.message_id, DAY);
      if (config.ownerTakeoverMinutes > 0)
        await store.set(keys.pause(connId, chatId), true, config.ownerTakeoverMinutes * 60);
      if (text) await appendHistory(connId, chatId, { role: "assistant", text, ownerMessageId: msg.message_id });
      return;
    }

    if (!text) return;
    const history = await appendHistory(connId, chatId, { role: "user", text }, msg.message_id);

    if (!conn.enabled || !conn.canReply) return;
    if (isExcluded(msg.chat)) return;
    if (isStale(msg)) return;
    if (await ownerBlocks(connId, conn.ownerId, msg)) return;

    await ctx.replyWithChatAction("typing").catch(() => {});

    let reply: GenerateResult;
    try {
      reply = await generateReply({
        system: config.persona + contextLine(msg),
        history,
        maxTokens: config.maxReplyTokens,
      });
    } catch (err) {
      console.error("[ai] 生成失败", err);
      return; // 出错就不回，避免发出奇怪的内容
    }
    if (!reply.text) return;
    // 生成要花几秒，期间主人可能已经亲自回复或发了 /off
    if (await ownerBlocks(connId, conn.ownerId, msg)) return;

    // grammY 会自动带上 business_connection_id
    for (const { text: body, entities } of toMessages(reply.text, reply.sources))
      await ctx.reply(body, entities.length ? { entities, link_preview_options: { is_disabled: true } } : undefined);
    await appendHistory(connId, chatId, { role: "assistant", text: reply.text });
  });

  // 3) 你直接和机器人私聊：开关命令
  bot.command("off", async (ctx) => {
    if (!isOwner(ctx.from?.id)) return;
    await store.set(keys.globalOff(ctx.from!.id), true);
    await ctx.reply("已暂停全部自动回复。发 /on 恢复。");
  });
  bot.command("on", async (ctx) => {
    if (!isOwner(ctx.from?.id)) return;
    await store.del(keys.globalOff(ctx.from!.id));
    await ctx.reply("自动回复已开启。");
  });
  bot.command(["status", "start"], async (ctx) => {
    // 还没配置主人时，告诉对方自己的 ID，方便填写 OWNER_ID
    if (!config.ownerIds.length) {
      await ctx.reply(`你的 Telegram ID：${ctx.from?.id}\n如果你是机器人的主人，请把它填到 OWNER_ID 并重启。`);
      return;
    }
    if (!isOwner(ctx.from?.id)) return;
    const off = await store.get(keys.globalOff(ctx.from!.id));
    await ctx.reply(
      `自动回复：${off ? "已暂停" : "开启中"}\nAI：${config.provider}\n` +
        `排除名单：${config.excludeChats.join(", ") || "无"}\n` +
        `手动回复后暂停：${config.ownerTakeoverMinutes} 分钟`,
    );
  });

  bot.catch((err) => console.error("[bot] 处理出错", err.error));
  return bot;
}

const MAX_MESSAGE_LENGTH = 4096; // Telegram 单条消息的上限

interface OutgoingMessage {
  text: string;
  entities: MessageEntity[];
}

/**
 * 把回复拆成 Telegram 能发出的消息，太长就分多条。
 * 联网搜索时在末尾附上可点击的来源（各家 AI 都要求展示），放不下就单独发一条。
 */
export function toMessages(text: string, sources: Source[]): OutgoingMessage[] {
  const messages: OutgoingMessage[] = [];
  while (text.length > MAX_MESSAGE_LENGTH) {
    // 尽量在换行处断开；没有合适的换行就硬切，但不切开 emoji
    let end = text.lastIndexOf("\n", MAX_MESSAGE_LENGTH);
    if (end < MAX_MESSAGE_LENGTH / 2) end = MAX_MESSAGE_LENGTH;
    if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    messages.push({ text: text.slice(0, end), entities: [] });
    text = text.slice(end).trimStart();
  }
  if (text) messages.push({ text, entities: [] });
  if (!sources.length) return messages;

  // 限制数量和标题长度，保证来源本身不会超过一条消息
  const shown = sources.slice(0, 50).map(({ title, url }) => ({ title: [...title].slice(0, 30).join(""), url }));
  const block = "来源：" + shown.map((s) => s.title).join("、");
  let last = messages.at(-1);
  if (last && last.text.length + 2 + block.length <= MAX_MESSAGE_LENGTH) last.text += "\n\n";
  else messages.push((last = { text: "", entities: [] }));
  let offset = last.text.length + "来源：".length;
  last.text += block;
  for (const { title, url } of shown) {
    last.entities.push({ type: "text_link", offset, length: title.length, url });
    offset += title.length + 1;
  }
  return messages;
}

function contextLine(msg: Message): string {
  const name = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ");
  const now = new Date().toLocaleString("zh-CN", { timeZone: config.timeZone });
  return `\n\n当前对方：${name || "未知"}${msg.from?.username ? ` (@${msg.from.username})` : ""}\n当前时间：${now}`;
}
