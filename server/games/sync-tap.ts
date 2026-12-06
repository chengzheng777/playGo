import type {
  GameOutcome,
  PartyGameAction,
  SyncTapPhase,
  SyncTapView,
} from "../../shared/protocol";
import type { PartyGame, PartyParticipant } from "./party";

export const SYNC_TAP_THRESHOLDS = [
  300, 260, 220, 190, 160, 135, 115, 100, 85, 75, 65, 55,
] as const;
export const SYNC_TAP_LIVES = 3;
export const SYNC_TAP_COUNTDOWN_MS = 3_000;
export const SYNC_TAP_WINDOW_MS = 2_000;
export const SYNC_TAP_RESULT_MS = 3_000;
export const SYNC_TAP_MIN_DELAY_MS = 1_500;
export const SYNC_TAP_MAX_DELAY_MS = 4_000;

/**
 * 018 同一秒 · 服务端权威规则。
 *
 * 全员在同一瞬间按下，极差 ≤ 阈值就过关；抢跑、少按、差太多都算一次失误。
 * 只用「服务端收到消息的时间」判定，不信客户端时间。
 */
export class SyncTapGame implements PartyGame {
  readonly gameId = "sync-tap" as const;
  phase: SyncTapPhase = "countdown";
  outcome?: GameOutcome;

  private readonly players: PartyParticipant[];
  private level = 1;
  private lives = SYNC_TAP_LIVES;
  private phaseEndsAt: number;
  private taps = new Map<string, number>();
  private deltaMs: number | null = null;
  private lastError: "early" | "missing" | "spread" | null = null;

  constructor(players: PartyParticipant[], now: number) {
    this.players = players.map((player) => ({ ...player }));
    this.phaseEndsAt = now + SYNC_TAP_COUNTDOWN_MS;
  }

  get threshold(): number {
    return SYNC_TAP_THRESHOLDS[Math.min(this.level, SYNC_TAP_THRESHOLDS.length) - 1];
  }

  viewFor(_playerId: string): SyncTapView {
    const times = [...this.taps.values()];
    const earliest = times.length > 0 ? Math.min(...times) : null;
    return {
      gameId: this.gameId,
      phase: this.phase,
      level: this.level,
      totalLevels: SYNC_TAP_THRESHOLDS.length,
      thresholdMs: this.threshold,
      deadline: this.phaseEndsAt,
      taps: this.players.map((player) => {
        const tapAt = this.taps.get(player.id);
        return {
          id: player.id,
          name: player.name,
          avatar: { ...player.avatar },
          ms: tapAt !== undefined && earliest !== null ? tapAt - earliest : null,
        };
      }),
      deltaMs: this.deltaMs,
      livesLeft: this.lives,
      lastError: this.lastError,
      outcome: this.outcome,
    };
  }

  action(playerId: string, action: PartyGameAction, now: number): boolean {
    if (action.type !== "tap") return false;
    if (this.phase !== "window") {
      // 抢跑：窗口没开就按，直接失败
      if (this.phase === "countdown" || this.phase === "ready") {
        return this.fail(now, "early");
      }
      return false;
    }
    if (!this.players.some((player) => player.id === playerId)) return false;
    if (this.taps.has(playerId)) return false;
    this.taps.set(playerId, now);
    if (this.taps.size >= this.connectedCount()) this.settle(now);
    return true;
  }

  tick(now: number): boolean {
    if (now < this.phaseEndsAt) return false;
    if (this.phase === "countdown") {
      this.phase = "ready";
      this.phaseEndsAt = now + SYNC_TAP_MIN_DELAY_MS;
      return true;
    }
    if (this.phase === "ready") {
      // 随机等待，防止数拍子；到点开窗口
      const extra = Math.random() * (SYNC_TAP_MAX_DELAY_MS - SYNC_TAP_MIN_DELAY_MS);
      this.phase = "window";
      this.phaseEndsAt = now + extra + SYNC_TAP_WINDOW_MS;
      return true;
    }
    if (this.phase === "window") {
      return this.settle(now);
    }
    if (this.phase === "result") {
      this.nextLevel(now);
      return true;
    }
    return false;
  }

  setConnected(playerId: string, connected: boolean): boolean {
    const player = this.players.find((item) => item.id === playerId);
    if (!player || player.connected === connected) return false;
    player.connected = connected;
    return true;
  }

  private connectedCount(): number {
    return Math.max(1, this.players.filter((player) => player.connected).length);
  }

  private settle(now: number): boolean {
    const times = [...this.taps.values()];
    this.deltaMs = times.length > 0 ? Math.max(...times) - Math.min(...times) : null;

    if (this.taps.size < 2) {
      return this.fail(now, "missing");
    }
    if (this.taps.size < this.connectedCount()) {
      return this.fail(now, "missing");
    }
    if ((this.deltaMs ?? 0) > this.threshold) {
      return this.fail(now, "spread");
    }

    this.lastError = null;
    if (this.level >= SYNC_TAP_THRESHOLDS.length) {
      this.phase = "ended";
      this.outcome = { result: "win", winnerIds: this.players.map((player) => player.id) };
      return true;
    }
    this.phase = "result";
    this.lastError = null;
    this.phaseEndsAt = now + SYNC_TAP_RESULT_MS;
    return true;
  }

  private fail(now: number, reason: "early" | "missing" | "spread"): boolean {
    this.lastError = reason;
    this.lives -= 1;
    if (this.lives <= 0) {
      this.phase = "ended";
      this.outcome = { result: "lose", winnerIds: [] };
      return true;
    }
    this.phase = "result";
    this.phaseEndsAt = now + SYNC_TAP_RESULT_MS;
    return true;
  }

  private nextLevel(now: number): void {
    if (this.lastError !== null) {
      // 失败重试同一关
      this.taps.clear();
      this.deltaMs = null;
      this.lastError = null;
      this.phase = "countdown";
      this.phaseEndsAt = now + SYNC_TAP_COUNTDOWN_MS;
      return;
    }
    this.level += 1;
    this.taps.clear();
    this.deltaMs = null;
    this.lastError = null;
    this.phase = "countdown";
    this.phaseEndsAt = now + SYNC_TAP_COUNTDOWN_MS;
  }
}
