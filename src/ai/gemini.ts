import { GoogleGenAI } from "@google/genai";
import { normalizeHistory, type AIProvider, type GenerateInput } from "./types.js";

export class GeminiProvider implements AIProvider {
  readonly name = "gemini";
  private ai: GoogleGenAI;

  constructor(apiKey: string, private model: string) {
    if (!apiKey) throw new Error("缺少 GEMINI_API_KEY");
    this.ai = new GoogleGenAI({ apiKey });
  }

  async generate({ system, history, maxTokens }: GenerateInput): Promise<string> {
    const res = await this.ai.models.generateContent({
      model: this.model,
      contents: normalizeHistory(history).map((t) => ({
        role: t.role === "assistant" ? "model" : "user",
        parts: [{ text: t.text }],
      })),
      config: { systemInstruction: system, maxOutputTokens: maxTokens },
    });
    return (res.text ?? "").trim();
  }
}
