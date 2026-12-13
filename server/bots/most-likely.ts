import type { MostLikelyAction, MostLikelyView } from "../../shared/protocol";

/** 谁最可能：只做投票；电脑不懂人，随机投一个其他在线玩家 */
export function decideMostLikely(view: MostLikelyView, botId: string): MostLikelyAction | null {
  if (view.phase !== "vote" || view.votedIds.includes(botId)) return null;

  const targets = view.players.filter((player) => player.connected && player.id !== botId);
  if (targets.length === 0) return { type: "vote", targetId: null };

  const target = targets[Math.floor(Math.random() * targets.length)];
  return { type: "vote", targetId: target.id };
}
