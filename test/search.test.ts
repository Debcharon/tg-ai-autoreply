// 用假的 AI 接口检查三家的联网搜索请求和来源解析
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, beforeEach, test } from "node:test";

let requests: { path: string; body: any }[] = [];
let respond: (path: string, body: any) => { status?: number; json: unknown };
const ai = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const parsed = JSON.parse(body);
    requests.push({ path: req.url!, body: parsed });
    const { status = 200, json } = respond(req.url!, parsed);
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(json));
  });
});
await new Promise<void>((r) => ai.listen(0, "127.0.0.1", r));
after(() => {
  ai.closeAllConnections();
  ai.close();
});
const base = `http://127.0.0.1:${(ai.address() as AddressInfo).port}`;

Object.assign(process.env, {
  STORE: "memory",
  WEB_SEARCH: "on",
  GEMINI_API_KEY: "test",
  GOOGLE_GEMINI_BASE_URL: base,
  ANTHROPIC_API_KEY: "test",
  ANTHROPIC_BASE_URL: base,
  OPENAI_API_KEY: "test",
  OPENAI_BASE_URL: "",
  TZ_DISPLAY: "Asia/Shanghai",
});
const { generateReply, searchEnabled } = await import("../src/ai/index.js");
const { OpenAIProvider } = await import("../src/ai/openai.js");
const { config } = await import("../src/config.js");
const { toMessages } = await import("../src/bot.js");

const input = { system: "S", history: [{ role: "user" as const, text: "今天天气" }], maxTokens: 500 };

beforeEach(() => {
  requests = [];
  config.webSearch = true;
  config.openai.baseURL = undefined;
});

test("Gemini：带上搜索工具，返回来源和搜索建议", async () => {
  config.provider = "gemini";
  respond = () => ({
    json: {
      candidates: [
        {
          content: { role: "model", parts: [{ text: "晴天" }] },
          groundingMetadata: {
            webSearchQueries: ["上海 天气"],
            groundingChunks: [{ web: { title: "weather.com", uri: "https://redirect.example/1" } }],
          },
        },
      ],
    },
  });
  assert.deepEqual(await generateReply(input), {
    text: "晴天",
    sources: [
      { title: "weather.com", url: "https://redirect.example/1" },
      { title: "Google：上海 天气", url: `https://www.google.com/search?q=${encodeURIComponent("上海 天气")}` },
    ],
  });
  assert.deepEqual(requests[0].body.tools, [{ googleSearch: {} }]);
});

test("搜索请求失败时退回普通回复", async () => {
  config.provider = "gemini";
  respond = (_path, body) =>
    body.tools
      ? { status: 400, json: { error: { code: 400, message: "not available", status: "INVALID_ARGUMENT" } } }
      : { json: { candidates: [{ content: { role: "model", parts: [{ text: "不清楚" }] } }] } };
  assert.deepEqual(await generateReply(input), { text: "不清楚", sources: [] });
});

test("搜索后没有文字时也退回普通回复", async () => {
  config.provider = "gemini";
  respond = (_path, body) => ({
    json: { candidates: [{ content: { role: "model", parts: body.tools ? [] : [{ text: "不清楚" }] } }] },
  });
  assert.equal((await generateReply(input)).text, "不清楚");
  assert.equal(requests.length, 2);
});

test("Claude：pause_turn 后继续，只取搜索之后的文字", async () => {
  config.provider = "claude";
  const citation = (url: string) => ({ type: "web_search_result_location", url, title: "t", cited_text: "c", encrypted_index: "x" });
  const paused = [
    { type: "text", text: "我来搜一下" },
    { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "q" } },
  ];
  respond = () =>
    requests.length === 1
      ? { json: { content: paused, stop_reason: "pause_turn" } }
      : {
          json: {
            content: [
              { type: "web_search_tool_result", tool_use_id: "s1", content: [] },
              { type: "text", text: "今天" },
              { type: "text", text: "晴", citations: [citation("https://www.a.com/1"), citation("https://www.a.com/1")] },
            ],
            stop_reason: "end_turn",
          },
        };
  assert.deepEqual(await generateReply(input), {
    text: "今天晴",
    sources: [{ title: "a.com", url: "https://www.a.com/1" }],
  });
  assert.equal(requests[0].body.tools[0].max_uses, 2);
  assert.deepEqual(requests[1].body.messages.at(-1), { role: "assistant", content: paused });
});

test("Claude：两次搜索之间的回答和来源都保留，搜索过程不保留", async () => {
  config.provider = "claude";
  const search = (id: string) => [
    { type: "server_tool_use", id, name: "web_search", input: { query: "q" } },
    { type: "web_search_tool_result", tool_use_id: id, content: [] },
  ];
  const cited = (text: string, url: string) => ({
    type: "text",
    text,
    citations: [{ type: "web_search_result_location", url, title: "t", cited_text: "c", encrypted_index: "x" }],
  });
  respond = () => ({
    json: {
      content: [
        { type: "text", text: "我来搜一下" },
        ...search("s1"),
        { type: "text", text: "上海" },
        cited("晴天", "https://a.com/1"),
        ...search("s2"),
        cited("北京下雪", "https://b.com/2"),
      ],
      stop_reason: "end_turn",
    },
  });
  assert.deepEqual(await generateReply(input), {
    text: "上海晴天\n北京下雪",
    sources: [
      { title: "a.com", url: "https://a.com/1" },
      { title: "b.com", url: "https://b.com/2" },
    ],
  });
});

test("OpenAI：走 Responses API，去掉正文里的 Markdown 链接", async () => {
  const link = "https://a.com/1?utm_source=openai";
  respond = () => ({
    json: {
      object: "response",
      output: [
        { type: "web_search_call", id: "w", status: "completed" },
        {
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: `今天晴 ([a.com](${link}))。详见[天气网](${link})`,
              annotations: [{ type: "url_citation", url: link, title: "A", start_index: 4, end_index: 9 }],
            },
          ],
        },
      ],
    },
  });
  const res = await new OpenAIProvider("test", "gpt-5-mini", base).generate({ ...input, search: true });
  assert.deepEqual(res, { text: "今天晴。详见天气网", sources: [{ title: "a.com", url: link }] });
  assert.equal(requests[0].path, "/responses");
  assert.equal(requests[0].body.tools[0].type, "web_search");
  assert.equal(requests[0].body.store, false);
});

test("关闭时或使用兼容接口时不搜索", async () => {
  config.provider = "openai";
  assert.equal(searchEnabled(), true);
  config.openai.baseURL = "https://api.deepseek.com";
  assert.equal(searchEnabled(), false);

  config.provider = "claude";
  config.webSearch = false;
  respond = () => ({ json: { content: [{ type: "text", text: "嗯" }], stop_reason: "end_turn" } });
  assert.deepEqual(await generateReply(input), { text: "嗯", sources: [] });
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(requests[0].body.max_tokens, 500);
});

test("来源以可点击链接附在末尾，位置正确", () => {
  const sources = [
    { title: "a.com", url: "https://a.com/1" },
    { title: "b.com", url: "https://b.com/2" },
  ];
  const [{ text, entities }, ...rest] = toMessages("晴天😀", sources);
  assert.equal(rest.length, 0);
  assert.equal(text, "晴天😀\n\n来源：a.com、b.com");
  assert.deepEqual(entities.map((e) => text.slice(e.offset, e.offset + e.length)), ["a.com", "b.com"]);
  assert.deepEqual(toMessages("嗯", []), [{ text: "嗯", entities: [] }]);
});

test("超过 4096 字符时分多条发送，不丢内容和来源", () => {
  const source = { title: "example.com", url: "https://example.com" };
  const near = toMessages("字".repeat(4090), [source]);
  assert.deepEqual(near.map((m) => m.text.length), [4090, "来源：example.com".length]);
  assert.equal(near[1].text.slice(near[1].entities[0].offset), "example.com");

  const long = "a" + "😀".repeat(4000);
  const parts = toMessages(long, []);
  assert.equal(parts.map((m) => m.text).join(""), long);
  assert.ok(parts.every((m) => m.text.length <= 4096 && !/\p{Surrogate}/u.test(m.text)));

  const many = Array.from({ length: 80 }, () => ({ title: "😀".repeat(100), url: "https://example.com" }));
  assert.ok(toMessages("嗯", many).every((m) => m.text.length <= 4096 && m.entities.length <= 100));
});
