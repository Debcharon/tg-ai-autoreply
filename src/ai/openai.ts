import OpenAI from "openai";
import { normalizeHistory, type AIProvider, type GenerateInput } from "./types.js";

/** OpenAI 以及任何 OpenAI 兼容接口（DeepSeek、通义千问、OpenRouter、Ollama 等，改 OPENAI_BASE_URL 即可） */
export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  private client: OpenAI;

  constructor(apiKey: string, private model: string, baseURL?: string) {
    if (!apiKey) throw new Error("缺少 OPENAI_API_KEY");
    this.client = new OpenAI({ apiKey, baseURL });
  }

  async generate({ system, history, maxTokens }: GenerateInput): Promise<string> {
    const res = await this.client.chat.completions.create({
      model: this.model,
      max_completion_tokens: maxTokens,
      messages: [
        { role: "system", content: system },
        ...normalizeHistory(history).map((t) => ({ role: t.role, content: t.text })),
      ],
    });
    return (res.choices[0]?.message?.content ?? "").trim();
  }
}
