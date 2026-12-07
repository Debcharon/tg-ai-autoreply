/** 一条对话历史。user = 对方，assistant = 你（或机器人代你发的） */
export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface GenerateInput {
  system: string;
  history: ChatTurn[]; // 按时间顺序，最后一条是对方的新消息
  maxTokens: number;
}

export interface AIProvider {
  readonly name: string;
  generate(input: GenerateInput): Promise<string>;
}

/** 把连续同角色的消息合并，并保证第一条是 user（Claude/Gemini 都要求） */
export function normalizeHistory(history: ChatTurn[]): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of history) {
    if (!t.text.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.text += "\n" + t.text;
    else out.push({ ...t });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}
