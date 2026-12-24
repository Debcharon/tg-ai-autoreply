import OpenAI from "openai";
import { config } from "../config.js";
import {
  MAX_SEARCHES,
  normalizeHistory,
  toSources,
  type AIProvider,
  type GenerateInput,
  type GenerateResult,
} from "./types.js";

// 正文里的 Markdown 链接在 Telegram 里会显示成一串网址，所以去掉，来源统一放在末尾
const LINK = String.raw`\[([^\]]*)\]\(https?:[^)\s]+\)`;
function stripLinks(text: string): string {
  return text
    .replace(new RegExp(String.raw`\s*\(${LINK}(?:[,;]?\s*${LINK})*\)`, "g"), "")
    .replace(new RegExp(LINK, "g"), "$1");
}

/** OpenAI 以及任何 OpenAI 兼容接口（DeepSeek、通义千问、OpenRouter、Ollama 等，改 OPENAI_BASE_URL 即可） */
export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  private client: OpenAI;

  constructor(apiKey: string, private model: string, baseURL?: string) {
    if (!apiKey) throw new Error("缺少 OPENAI_API_KEY");
    this.client = new OpenAI({ apiKey, baseURL });
  }

  async generate(input: GenerateInput): Promise<GenerateResult> {
    if (input.search) return this.generateWithSearch(input);
    const { system, history, maxTokens } = input;
    const res = await this.client.chat.completions.create({
      model: this.model,
      max_completion_tokens: maxTokens,
      messages: [
        { role: "system", content: system },
        ...normalizeHistory(history).map((t) => ({ role: t.role, content: t.text })),
      ],
    });
    return { text: (res.choices[0]?.message?.content ?? "").trim(), sources: [] };
  }

  /** 普通模型的联网搜索只在 Responses API 里提供 */
  private async generateWithSearch({ system, history, maxTokens }: GenerateInput): Promise<GenerateResult> {
    const res = await this.client.responses.create({
      model: this.model,
      instructions: system,
      input: normalizeHistory(history).map((t) => ({ role: t.role, content: t.text })),
      max_output_tokens: maxTokens,
      max_tool_calls: MAX_SEARCHES,
      tools: [{ type: "web_search", user_location: { type: "approximate", timezone: config.timeZone } }],
      store: false, // 不在 OpenAI 保存聊天内容
    });
    const urls = res.output.flatMap((item) =>
      item.type !== "message"
        ? []
        : item.content.flatMap((c) =>
            c.type !== "output_text"
              ? []
              : c.annotations.flatMap((a) => (a.type === "url_citation" ? [a.url] : [])),
          ),
    );
    return { text: stripLinks(res.output_text).trim(), sources: toSources(urls) };
  }
}
