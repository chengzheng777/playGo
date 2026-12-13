import type { GameAction } from "../../shared/protocol";

/** 电脑一台决策周期内要做的动作；chat 和 action 可以同时存在 */
export interface BotDecision {
  action?: GameAction;
  /** 发到房间公屏的文本（电脑以自己名义说话） */
  chat?: string;
  /** 这个动作前要等多久，毫秒；由调度器负责 */
  delayMs?: number;
}
