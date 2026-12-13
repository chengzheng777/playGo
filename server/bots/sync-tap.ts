import type { SyncTapAction, SyncTapView } from "../../shared/protocol";

export interface SyncTapPlan {
  action: SyncTapAction;
  delayMs: number;
}

/**
 * 同一秒：只在 window 阶段按，绝不抢跑。
 * 有真人按了就 10–35ms 内跟随；没有真人时临近窗口结束自己按；
 * 全员都是电脑时由先按的一台带头，其余跟随。
 */
export function planSyncTap(
  view: SyncTapView,
  botId: string,
  now: number,
  humanIds: ReadonlySet<string>,
): SyncTapPlan | null {
  if (view.phase !== "window") return null;

  const me = view.taps.find((tap) => tap.id === botId);
  if (me && me.ms !== null) return null;

  const tapped = view.taps.filter((tap) => tap.ms !== null);
  const humanTapped = tapped.some((tap) => humanIds.has(tap.id));

  // 跟着真人按：极差由电脑的延迟决定，稳定落在低阈值内
  if (humanTapped) {
    return { action: { type: "tap" }, delayMs: 10 + Math.random() * 25 };
  }

  // 全电脑局：第一台按完后，其余立刻跟随
  if (humanIds.size === 0 && tapped.length > 0) {
    return { action: { type: "tap" }, delayMs: 10 + Math.random() * 20 };
  }

  // 全电脑局：看到窗口就一起按，不用等真人
  if (humanIds.size === 0 && tapped.length === 0) {
    return { action: { type: "tap" }, delayMs: 10 + Math.random() * 20 };
  }

  // 没有真人可跟：窗口快结束时自行按下（电脑不是故意不按）
  // 决策 tick 是 500ms 一次，留够两个 tick 的余量，避免还没按窗口就关了
  if (view.deadline - now <= 900) {
    return { action: { type: "tap" }, delayMs: Math.random() * 20 };
  }

  return null;
}
