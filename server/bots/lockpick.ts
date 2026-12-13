import type { LockpickView } from "../../shared/protocol";
import type { BotDecision } from "./types";

/**
 * 协作开锁：电脑只负责把自己那 2 条线索念到公屏，不代提交密码。
 * 每关只发一次；破译仍由真人完成。
 */
export function decideLockpick(view: LockpickView, sentStage: number | null): BotDecision | null {
  if (view.phase !== "playing") return null;
  if (view.clues.length === 0) return null;
  if (sentStage === view.stageIndex) return null;

  return {
    chat: `我的线索：${view.clues.join("；")}`,
    delayMs: 2_000 + Math.random() * 3_000,
  };
}
