import { config, type ProviderName } from "../config.js";
import { GeminiProvider } from "./gemini.js";
import { OpenAIProvider } from "./openai.js";
import { ClaudeProvider } from "./claude.js";

export * from "./types.js";
import type { AIProvider } from "./types.js";

let cached: AIProvider | undefined;

export function getProvider(name: ProviderName = config.provider): AIProvider {
  if (cached && cached.name === name) return cached;
  switch (name) {
    case "gemini":
      cached = new GeminiProvider(config.gemini.apiKey, config.gemini.model);
      break;
    case "openai":
      cached = new OpenAIProvider(config.openai.apiKey, config.openai.model, config.openai.baseURL);
      break;
    case "claude":
      cached = new ClaudeProvider(config.claude.apiKey, config.claude.model);
      break;
    default:
      throw new Error(`未知的 AI_PROVIDER: ${name}（可选 gemini / openai / claude）`);
  }
  return cached;
}
