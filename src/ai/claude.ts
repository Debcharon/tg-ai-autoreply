import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import {
  MAX_SEARCHES,
  normalizeHistory,
  toSources,
  type AIProvider,
  type GenerateInput,
  type GenerateResult,
} from "./types.js";

export class ClaudeProvider implements AIProvider {
  readonly name = "claude";
  private client: Anthropic;

  constructor(apiKey: string, private model: string) {
    if (!apiKey) throw new Error("缺少 ANTHROPIC_API_KEY");
    this.client = new Anthropic({ apiKey });
  }

  async generate({ system, history, maxTokens, search }: GenerateInput): Promise<GenerateResult> {
    const messages: Anthropic.MessageParam[] = normalizeHistory(history).map((t) => ({
      role: t.role,
      content: t.text,
    }));
    const content: Anthropic.ContentBlock[] = [];
    // 搜索较久时 API 会先返回 pause_turn，把内容原样发回去就能继续
    for (let i = 0; i < 3; i++) {
      const res = await this.client.messages.create({
        model: this.model,
        max_tokens: maxTokens,
        system,
        messages,
        tools: search
          ? [
              {
                type: "web_search_20250305",
                name: "web_search",
                max_uses: MAX_SEARCHES,
                user_location: { type: "approximate", timezone: config.timeZone },
              },
            ]
          : undefined,
      });
      content.push(...res.content);
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    // 只取最后一次搜索之后的文字，前面的是“我来搜一下”之类的过程
    const lastTool = content.map((b) => b.type !== "text").lastIndexOf(true);
    const texts = content.slice(lastTool + 1).filter((b) => b.type === "text");
    const urls = texts.flatMap((b) =>
      (b.citations ?? []).flatMap((c) => (c.type === "web_search_result_location" ? [c.url] : [])),
    );
    return { text: texts.map((b) => b.text).join("").trim(), sources: toSources(urls) };
  }
}
