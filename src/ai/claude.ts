import Anthropic from "@anthropic-ai/sdk";
import { normalizeHistory, type AIProvider, type GenerateInput } from "./types.js";

export class ClaudeProvider implements AIProvider {
  readonly name = "claude";
  private client: Anthropic;

  constructor(apiKey: string, private model: string) {
    if (!apiKey) throw new Error("缺少 ANTHROPIC_API_KEY");
    this.client = new Anthropic({ apiKey });
  }

  async generate({ system, history, maxTokens }: GenerateInput): Promise<string> {
    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      system,
      messages: normalizeHistory(history).map((t) => ({ role: t.role, content: t.text })),
    });
    return res.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
  }
}
