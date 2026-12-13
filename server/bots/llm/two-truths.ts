import type { TwoTruthsAction, TwoTruthsView } from "../../../shared/protocol";
import { TWO_TRUTHS_MAX_LINE, TWO_TRUTHS_MIN_LINE } from "../../games/two-truths";
import { decideTwoTruths } from "../two-truths";
import type { LlmClient } from "./types";

const SYSTEM_PROMPT = [
  "你在玩聚会游戏「两真一假」。",
  "你是一个虚拟电脑玩家，不涉及任何真实人物、隐私、政治、色情或暴力内容。",
  "请写三句关于你自己的短句：前两句是设定，第三句是谎话。",
  `每句 ${TWO_TRUTHS_MIN_LINE}–${TWO_TRUTHS_MAX_LINE} 个字符，三句互不相同。`,
  '只输出 JSON 字符串数组，例如 ["我养过一只猫","我会做番茄炒蛋","我坐过火箭"]，不要解释。',
].join("\n");

/** 从模型输出里取出三句并重新校验；不合格就返回 null，由调用方回退句库 */
export function parseTwoTruthsLines(raw: string): [string, string, string] | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start < 0 || end <= start) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 3) return null;

  const lines = parsed.map((value) => (typeof value === "string" ? value.trim() : ""));
  if (
    lines.some(
      (line) =>
        line.length < TWO_TRUTHS_MIN_LINE ||
        line.length > TWO_TRUTHS_MAX_LINE ||
        /[\r\n]/.test(line),
    )
  ) {
    return null;
  }
  if (new Set(lines).size !== 3) return null;

  return lines as [string, string, string];
}

/** 两真一假的写词阶段：优先让模型生成，失败/超时/格式不对就回退内置句库 */
export async function decideTwoTruthsWithLlm(
  view: TwoTruthsView,
  botId: string,
  llm: LlmClient,
): Promise<TwoTruthsAction | null> {
  if (view.phase !== "write" || view.submittedIds.includes(botId)) return null;

  const bot = view.players.find((player) => player.id === botId);
  try {
    const response = await llm.complete({
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `你的昵称是 ${JSON.stringify(bot?.name ?? "电脑")}。请生成三句。`,
        },
      ],
      maxTokens: 120,
      temperature: 0.9,
    });

    const lines = parseTwoTruthsLines(response.text);
    if (!lines) {
      console.warn(`[bots] 两真一假模型输出不合规，回退句库（${response.model}）`);
      return decideTwoTruths(view, botId);
    }
    return { type: "write", lines };
  } catch (error) {
    console.warn(
      "[bots] 两真一假模型调用失败，回退句库：",
      error instanceof Error ? error.message : error,
    );
    return decideTwoTruths(view, botId);
  }
}
