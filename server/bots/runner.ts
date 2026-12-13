import type { GameAction, Player } from "../../shared/protocol";
import type { RoomRecord } from "../rooms";
import { type BotContext, type BotDecide, decideBot } from "./index";
import type { LlmClient } from "./llm/types";
import { planSyncTap } from "./sync-tap";
import type { BotDecision } from "./types";

export interface BotHost {
  /** 把电脑动作交给对应游戏引擎；返回引擎是否接受了这次动作 */
  applyAction(record: RoomRecord, botId: string, action: GameAction, now: number): boolean;
  /** 电脑动作改变了状态，需要全量广播 */
  broadcast(record: RoomRecord): void;
  /** 电脑以自己名义发一条公屏消息 */
  chat(record: RoomRecord, botId: string, text: string): void;
}

export interface BotRunnerOptions {
  /** 配置了模型才有；当前只有两真一假的写词阶段会用到 */
  llm?: LlmClient | null | (() => LlmClient | null);
  /** 测试注入；生产默认走 decideBot */
  decide?: BotDecide;
}

type Timer = ReturnType<typeof setTimeout>;

/** 两台电脑动作之间至少隔这么久，避免一秒钟把一整局打完 */
const ACTION_GAP_MS = 450;

/**
 * 电脑调度器：只负责节奏和生命周期，具体决策在各自的 bot 模块里。
 * - 普通回合制：每 500ms 的 tick 里按 nextAt 行动。
 * - 同一秒：用 setTimeout 精确跟按，不占用高频轮询。
 * - LLM 决策：等待期间标记 pending，同一台电脑不会重复发请求。
 */
export class BotRunner {
  private readonly nextAt = new Map<string, number>();
  private readonly lockpickSent = new Map<string, number>();
  private readonly lastActionAt = new Map<string, number>();
  private readonly pending = new Set<string>();
  private readonly pendingTaps = new Set<string>();
  private readonly timers = new Map<string, Set<Timer>>();
  private readonly getLlm: () => LlmClient | null;
  private readonly decide: BotDecide;

  constructor(
    private readonly host: BotHost,
    options: BotRunnerOptions = {},
  ) {
    const llm = options.llm;
    this.getLlm = typeof llm === "function" ? llm : () => llm ?? null;
    this.decide = options.decide ?? decideBot;
  }

  start(record: RoomRecord): void {
    this.stop(record);
    const now = Date.now();
    // 同一秒要求全员在同一瞬间按，电脑不能错开决策 tick
    const sameTick = record.party?.gameId === "sync-tap";
    record.room.players
      .filter((player) => player.isBot)
      .forEach((bot, index) => {
        this.nextAt.set(this.key(record, bot), now + 800 + (sameTick ? 0 : index * 250));
      });
  }

  stop(record: RoomRecord): void {
    const prefix = `${record.room.code}:`;
    for (const [key, set] of this.timers) {
      if (!key.startsWith(prefix)) continue;
      for (const timer of set) clearTimeout(timer);
      this.timers.delete(key);
    }
    for (const map of [this.nextAt, this.lockpickSent, this.lastActionAt]) {
      for (const key of [...map.keys()]) {
        if (key.startsWith(prefix)) map.delete(key);
      }
    }
    for (const key of [...this.pending]) {
      if (key.startsWith(prefix)) this.pending.delete(key);
    }
    for (const key of [...this.pendingTaps]) {
      if (key.startsWith(prefix)) this.pendingTaps.delete(key);
    }
  }

  /** 返回是否有游戏状态变化（聊天不算） */
  tick(record: RoomRecord, now: number): boolean {
    if (record.room.phase !== "playing") return false;

    const bots = record.room.players.filter((player) => player.isBot);
    if (bots.length === 0) return false;
    if (!record.party && !record.uno) return false;

    let changed = false;

    for (const bot of bots) {
      const key = this.key(record, bot);
      if (this.pending.has(key)) continue;
      if ((this.nextAt.get(key) ?? 0) > now) continue;

      const game = record.party ?? record.uno;
      const context: BotContext = {
        lockpickSentStage: this.lockpickSent.get(key) ?? null,
        llm: this.getLlm(),
      };
      const result = this.decide(record, bot, now, context);

      if (result instanceof Promise) {
        this.pending.add(key);
        // 模型客户端自己有超时；这里留一个兜底，避免 Promise 异常时永远不再决策
        this.nextAt.set(key, now + 4_000);
        void result
          .then((decision) => {
            this.pending.delete(key);
            if (record.room.phase !== "playing") return;
            if (!record.room.players.some((player) => player.id === bot.id && player.isBot)) {
              return;
            }
            // 等待期间换了局或回到大厅：丢弃这次结果
            if (record.party !== game && record.uno !== game) return;
            if (this.applyDecision(record, bot, key, decision, Date.now(), false)) {
              this.host.broadcast(record);
            }
          })
          .catch((error) => {
            this.pending.delete(key);
            console.warn(
              "[bots] 电脑异步决策失败：",
              error instanceof Error ? error.message : error,
            );
            this.nextAt.set(key, Date.now() + 1_000);
          });
        continue;
      }

      if (this.applyDecision(record, bot, key, result, now, true)) {
        changed = true;
        break;
      }
    }

    return changed;
  }

  /** 真人刚做了动作：同一秒里让电脑立刻判断是否跟按 */
  onHumanAction(record: RoomRecord, action: GameAction, now: number): void {
    if (action.type !== "tap") return;
    if (record.party?.gameId !== "sync-tap") return;

    const humanIds = new Set(
      record.room.players
        .filter((player) => player.role === "player" && !player.isBot)
        .map((player) => player.id),
    );
    for (const bot of record.room.players.filter((player) => player.isBot)) {
      const view = record.party.viewFor(bot.id);
      if (view.gameId !== "sync-tap") continue;
      const plan = planSyncTap(view, bot.id, now, humanIds);
      if (plan) this.scheduleTap(record, bot, plan.action, plan.delayMs);
    }
  }

  private applyDecision(
    record: RoomRecord,
    bot: Player,
    key: string,
    decision: BotDecision | null,
    now: number,
    allowGap: boolean,
  ): boolean {
    if (!decision) {
      this.nextAt.set(key, now + 600);
      return false;
    }

    if (decision.chat) {
      const view = record.party?.viewFor(bot.id);
      if (view?.gameId === "lockpick") this.lockpickSent.set(key, view.stageIndex);
      this.scheduleChat(record, bot, decision.chat, decision.delayMs ?? 0);
    }

    if (!decision.action) {
      this.nextAt.set(key, now + (decision.delayMs ?? 900));
      return false;
    }

    if (record.party?.gameId === "sync-tap") {
      this.scheduleTap(record, bot, decision.action, decision.delayMs ?? 0);
      this.nextAt.set(key, now + 250);
      return false;
    }

    if (allowGap && now - (this.lastActionAt.get(record.room.code) ?? 0) < ACTION_GAP_MS) {
      this.nextAt.set(key, now + 300);
      return false;
    }

    if (this.host.applyAction(record, bot.id, decision.action, now)) {
      this.lastActionAt.set(record.room.code, now);
      this.nextAt.set(key, now + (decision.delayMs ?? 900));
      return true;
    }

    this.nextAt.set(key, now + (decision.delayMs ?? 900));
    return false;
  }

  private scheduleTap(record: RoomRecord, bot: Player, action: GameAction, delayMs: number): void {
    const game = record.party;
    if (!game) return;
    const view = game.viewFor(bot.id);
    if (view.gameId !== "sync-tap") return;

    const key = `${record.room.code}:${bot.id}:${view.level}:${view.deadline}`;
    if (this.pendingTaps.has(key)) return;
    this.pendingTaps.add(key);

    this.addTimer(
      record.room.code,
      () => {
        this.pendingTaps.delete(key);
        if (record.party !== game) return;
        if (this.host.applyAction(record, bot.id, action, Date.now())) {
          this.host.broadcast(record);
        }
      },
      delayMs,
    );
  }

  private scheduleChat(record: RoomRecord, bot: Player, text: string, delayMs: number): void {
    const game = record.party;
    this.addTimer(
      record.room.code,
      () => {
        if (record.room.phase !== "playing") return;
        if (!record.party || record.party.phase === "ended") return;
        if (game && record.party !== game) return;
        this.host.chat(record, bot.id, text);
      },
      delayMs,
    );
  }

  private addTimer(code: string, run: () => void, delayMs: number): void {
    const timer = setTimeout(
      () => {
        this.timers.get(code)?.delete(timer);
        run();
      },
      Math.max(0, delayMs),
    );
    timer.unref?.();

    let set = this.timers.get(code);
    if (!set) {
      set = new Set();
      this.timers.set(code, set);
    }
    set.add(timer);
  }

  private key(record: RoomRecord, bot: Player): string {
    return `${record.room.code}:${bot.id}`;
  }
}
