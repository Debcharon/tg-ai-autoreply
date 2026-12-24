# Telegram AI 自动回复（Telegram Business 聊天机器人）

把这个机器人连接到你自己的 Telegram 账号后，别人私聊你时，它会用 AI 以你的口吻自动回复。

- AI 可切换：**Gemini（默认）**、OpenAI 及所有 OpenAI 兼容接口（DeepSeek、通义千问、OpenRouter、Ollama…）、Claude。改 `AI_PROVIDER` 即可。
- 可选联网搜索（`WEB_SEARCH=on`），需要最新信息时自动查，并附上来源。
- 带最近聊天记录作为上下文，可自定义语气（`PERSONA_PROMPT`）。
- 排除名单 / 白名单；你亲自回复后该聊天自动暂停一段时间，避免抢话。
- 只为 `OWNER_ID` 指定的账号工作，别人连接你的机器人不会生效。
- 和机器人私聊发 `/off`、`/on`、`/status` 一键开关。
- 存储可切换：**SQLite（默认）**、MySQL/MariaDB、PostgreSQL、Upstash Redis。
- 部署方式：自己的服务器（Docker 或 systemd，长轮询，不需要域名和 HTTPS），或者 Vercel webhook。

## 前提

1. **Telegram Premium**：只有 Premium 账号才能连接聊天机器人。
2. 在 [@BotFather](https://t.me/BotFather) 创建机器人，拿到 token；然后 `/mybots` → 选你的机器人 → **Bot Settings → Business Mode → 打开**。
3. 一个 AI 的 API key（Gemini 在 https://aistudio.google.com/apikey 申请）。
4. Node.js 26 LTS（推荐，最低 22.13，因为用了 Node 内置的 SQLite）；用 Docker 部署则不需要装 Node。

## 本地运行

```bash
npm install
cp .env.example .env    # 填 BOT_TOKEN 和 GEMINI_API_KEY
npm run dev
```

给机器人发 `/start`，把它回复的数字 ID 填到 `.env` 的 `OWNER_ID`，然后重启（**不填不会自动回复**）。

然后在 Telegram 手机端：**设置 → Telegram Business → 聊天机器人（Chatbots）**，输入你的机器人用户名，
选择要管理的聊天，并打开「回复消息」权限。连接成功后机器人会私聊你一条确认消息。
用另一个账号给你发私聊试试。

## 部署到自己的服务器（推荐）

机器人用长轮询主动向 Telegram 拉消息，**不需要域名、HTTPS 或开放端口**，服务器能访问 Telegram 和 AI 接口就行
（国内服务器需要能访问 api.telegram.org 和 Google/OpenAI 等接口）。

### 选存储

| STORE | 说明 |
|---|---|
| `sqlite` | 默认。数据存在 `./data/bot.db` 一个文件里，不用装任何数据库 |
| `mysql` | 已有 MySQL / MariaDB 时用。先建库和用户，表会自动创建：`DATABASE_URL=mysql://用户:密码@127.0.0.1:3306/tgbot` |
| `postgres` | `DATABASE_URL=postgres://用户:密码@127.0.0.1:5432/tgbot` |

MySQL 建库示例：
```sql
CREATE DATABASE tgbot CHARACTER SET utf8mb4;
CREATE USER 'tgbot'@'%' IDENTIFIED BY '换成你的密码';
GRANT ALL ON tgbot.* TO 'tgbot'@'%';
```

### 方式一：Docker

镜像已发布（amd64 / arm64）：`microcharon/tg-ai-autoreply`（Docker Hub）和 `ghcr.io/debcharon/tg-ai-autoreply`。
`latest` 跟随 main 分支，版本号标签跟随 Release。只需要 `docker-compose.yml` 和 `.env` 两个文件：

```bash
cp .env.example .env      # 填 BOT_TOKEN、OWNER_ID、GEMINI_API_KEY，选 STORE
docker compose pull
docker compose up -d
docker compose logs -f    # 看到「机器人已启动」就行
```
SQLite 数据保存在宿主机的 `./data` 目录。数据库装在宿主机上时，`DATABASE_URL` 的主机名写 `host.docker.internal`
（MySQL 需要允许来自 Docker 网段的连接，即 `bind-address` 不能只绑 127.0.0.1）。

### 方式二：systemd（不用 Docker）

```bash
sudo mkdir -p /opt/tg-ai-autoreply && sudo chown $USER /opt/tg-ai-autoreply
# 把代码放进去，然后：
cd /opt/tg-ai-autoreply
npm ci --omit=dev
cp .env.example .env      # 填好
npm start                 # 先前台跑一下确认没问题，Ctrl+C 退出
# 修改 deploy/tg-ai-autoreply.service 里的 User，然后：
sudo cp deploy/tg-ai-autoreply.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now tg-ai-autoreply
journalctl -u tg-ai-autoreply -f
```
运行用户要对 `/opt/tg-ai-autoreply/data` 有写权限。

> 同一个 BOT_TOKEN 同时只能有一个地方在运行（长轮询和 webhook 也不能同时用），否则会报 409 冲突。

## 部署到 Vercel

1. 把代码推到 GitHub，在 Vercel 导入项目（无需构建命令）。
2. Vercel → Storage → 添加 **Upstash Redis** 并关联到项目（serverless 上 SQLite 文件不能持久保存，所以要用它）。环境变量里不要设 `STORE=sqlite`。
3. 在 Environment Variables 里填 `.env.example` 里的变量（至少 `BOT_TOKEN`、`OWNER_ID`、`WEBHOOK_SECRET`、`GEMINI_API_KEY`）。
4. 部署后，在本地执行一次（.env 里要有同样的 `BOT_TOKEN` 和 `WEBHOOK_SECRET`）：
   ```bash
   npm run set-webhook -- https://你的项目.vercel.app
   ```
5. 想回到本地调试时直接 `npm run dev`，它会自动删除 webhook。

> AWS Lambda 也可以：`webhookCallback(bot, "aws-lambda-async")` 换个适配器即可，逻辑都在 `src/bot.ts`。

## 发布（维护者）

版本号用语义化版本 `vX.Y.Z`，由 [release-please](https://github.com/googleapis/release-please) 根据提交信息自动决定，不用手动改：

- 推送到 `main`：GitHub Actions 检查类型、构建镜像，并把 `latest` 推到 Docker Hub 和 GHCR。
- 同时 release-please 会维护一个「Release PR」：`fix:` 升补丁号，`feat:` 升次版本号，`feat!:` 或 `BREAKING CHANGE` 升主版本号（1.0 之前只升次版本号），并自动更新 `package.json` 和 `CHANGELOG.md`。`docs` / `ci` / `chore` 之类的提交不会触发发版。
- 合并 Release PR 后自动打 tag、创建 GitHub Release，发布镜像 `X.Y.Z`、`X.Y`、`X`（如 `1.2.3`、`1.2`、`1`；`0.x` 不打 `X`），并附上源码包和校验和。
- Dependabot 的依赖更新用 `fix(deps):`，所以会自动带出补丁版本；Actions 的更新用 `ci(deps):`，不触发发版。

## 切换 AI

| AI_PROVIDER | 需要的变量 | 说明 |
|---|---|---|
| `gemini` | `GEMINI_API_KEY`、`GEMINI_MODEL` | 默认 |
| `openai` | `OPENAI_API_KEY`、`OPENAI_MODEL`、`OPENAI_BASE_URL` | 改 base URL 可接 DeepSeek 等 |
| `claude` | `ANTHROPIC_API_KEY`、`CLAUDE_MODEL` | |

## 联网搜索

默认关闭，设 `WEB_SEARCH=on` 开启。AI 自己判断要不要搜，闲聊一般不会搜；搜过的回复末尾会附上可点击的来源。

| AI_PROVIDER | 搜索费用（另加 token 费用，以官网为准） | 限制 |
|---|---|---|
| `gemini` | 每月 5000 次免费，之后 $14 / 1000 次 | 免费层不支持，要付费账号；不能限制单条回复的搜索次数 |
| `openai` | $10 / 1000 次 | 只支持官方接口，设了 `OPENAI_BASE_URL` 时不会搜索 |
| `claude` | $10 / 1000 次 | |

- 任何能给你发私聊的人都可能触发搜索，建议在 AI 平台设置消费上限。
- 搜索失败时会退回普通回复，日志里有 `联网搜索失败`。
- 开启后单条回复的输出上限至少是 2048 token（搜索过程也占用），`MAX_REPLY_TOKENS` 更大时以它为准。
- Google 条款要求原样展示它的搜索建议组件，Telegram 里做不到，这里用 Google 搜索链接代替。用 Gemini 搜索前请自行确认能否接受。

## 注意事项

- Telegram 只允许机器人在**对方 24 小时内发过消息**的私聊里回复，所以只会被动回复，不会主动发消息。
- 只处理私聊；群聊不在 Telegram Business 的范围内。
- 图片、语音等非文字消息目前只会以 `[图片]`、`[语音消息]` 的描述传给 AI，不会识别内容。
- AI 出错时机器人保持沉默，不会发出错误信息。
- 你自己发的消息会记入上下文；在某个聊天里亲自回复后，机器人在那个聊天暂停 `OWNER_TAKEOVER_MINUTES` 分钟。AI 正在生成时你先回复了，那条 AI 回复也不会发出。
- 超过 `MAX_MESSAGE_AGE_MINUTES` 分钟（默认 5）的旧消息只记入上下文，不回复。

## 代码结构

```
api/webhook.ts       Vercel 入口
src/bot.ts           核心逻辑：连接、收消息、过滤、调用 AI、回复、开关命令
src/ai/              Gemini / OpenAI 兼容 / Claude 三个实现
src/store/           SQLite / MySQL / PostgreSQL / Upstash / 内存
src/config.ts        环境变量
src/dev.ts           长轮询入口（本地开发和自建服务器都用）
scripts/set-webhook.ts
Dockerfile, docker-compose.yml, deploy/*.service   服务器部署
```
