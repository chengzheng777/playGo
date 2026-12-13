import type { Player } from "../../shared/protocol";
import type { RoomRecord } from "../rooms";
import { decideTwoTruthsWithLlm } from "./llm/two-truths";
import type { LlmClient } from "./llm/types";
import { decideLockpick } from "./lockpick";
import { decideMostLikely } from "./most-likely";
import { planSyncTap } from "./sync-tap";
import { decideTwoTruths } from "./two-truths";
import type { BotDecision } from "./types";
import { decideUno } from "./uno";

export interface BotContext {
  /** 协作开锁里这台电脑上次播报线索的关卡；同一关不重复播 */
  lockpickSentStage: number | null;
  /** 配置了模型才有；当前只有两真一假的写词阶段会用到 */
  llm: LlmClient | null;
}

export type BotDecisionResult = BotDecision | null | Promise<BotDecision | null>;

export type BotDecide = (
  record: RoomRecord,
  bot: Player,
  now: number,
  context: BotContext,
) => BotDecisionResult;

export function humanIdsOf(record: RoomRecord): Set<string> {
  return new Set(
    record.room.players
      .filter((player) => player.role === "player" && !player.isBot)
      .map((player) => player.id),
  );
}

/**
 * 一台电脑当前要做什么。
 * 只读 record 里该游戏为 bot.id 裁剪出来的视图，不访问其他玩家的私密数据。
 */
export function decideBot(
  record: RoomRecord,
  bot: Player,
  now: number,
  context: BotContext,
): BotDecisionResult {
  if (record.uno) {
    const action = decideUno(record.uno.viewFor(bot.id), bot.id);
    return action ? { action, delayMs: 800 + Math.random() * 800 } : null;
  }

  if (!record.party) return null;
  const view = record.party.viewFor(bot.id);

  switch (view.gameId) {
    case "most-likely": {
      const action = decideMostLikely(view, bot.id);
      return action ? { action, delayMs: 1_200 + Math.random() * 1_800 } : null;
    }
    case "two-truths": {
      if (context.llm && view.phase === "write" && !view.submittedIds.includes(bot.id)) {
        return decideTwoTruthsWithLlm(view, bot.id, context.llm).then((action) =>
          action ? { action, delayMs: 900 } : null,
        );
      }
      const action = decideTwoTruths(view, bot.id);
      return action ? { action, delayMs: 1_500 + Math.random() * 2_500 } : null;
    }
    case "sync-tap": {
      const plan = planSyncTap(view, bot.id, now, humanIdsOf(record));
      return plan ? { action: plan.action, delayMs: plan.delayMs } : null;
    }
    case "lockpick":
      return decideLockpick(view, context.lockpickSentStage);
    default:
      return null;
  }
}
