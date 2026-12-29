import type {
  GameOutcome,
  PartyGameAction,
  SkiesPhase,
  SkiesPlayerView,
  SkiesView,
} from "../../shared/protocol";
import { names, stageSize } from "../../shared/skies/course";
import { decodeTick, fromBase64, SKIES_MAX_TICKS, SKIES_STEP } from "../../shared/skies/log";
import { game, type Input, initial } from "../../shared/skies/simulation";
import type { PartyGame, PartyParticipant } from "./party";

export const SKIES_ROUNDS = 3;
export const SKIES_COUNTDOWN_MS = 3_000;
export const SKIES_RACE_MS = 120_000;
export const SKIES_RESULT_MS = 5_000;
/** 自报用时与重放用时的最大允许偏差（秒） */
export const SKIES_TOLERANCE_S = 0.2;
/** 最多 8 人；新一局清空名单 */
export const SKIES_MAX_PLAYERS = 8;
/** 掉线宽限：这段时间内重连回来还能继续，超时才判 DNF */
export const SKIES_DROP_GRACE_MS = 8_000;

export interface SkiesProgressSample {
  round: number;
  seq: number;
  s: number;
  x: number;
  y: number;
  finished: boolean;
}

export interface SkiesFrame {
  round: number;
  players: { id: string; s: number; x: number; y: number; finished: boolean }[];
}

interface Entry {
  player: PartyParticipant;
  progress: number;
  live: { s: number; x: number; y: number } | null;
  time: number | null;
  finished: boolean;
  invalid: boolean;
  place: number | null;
  score: number;
  eliminated: boolean;
  /** 掉线时刻；重连会清空 */
  droppedAt: number | null;
}

const clamp = (x: number, l: number, h: number) => Math.max(l, Math.min(h, x));

/**
 * 服务端重放：把一段输入日志跑一遍确定性物理。
 *
 * 客户端自己跑本地模拟（零延迟手感），冲线时把整段日志交上来；
 * 服务端用同一份代码复算，得到真实用时。返回 null 表示日志不可信。
 */
export function replay(log: string, stage: number): number | null {
  const bytes = fromBase64(log);
  if (!bytes || bytes.length < 8 || bytes.length > SKIES_MAX_TICKS) return null;

  const u = initial();
  let won = false;
  const sim = game(u, (kind) => {
    if (kind === "win" || kind === "complete") won = true;
  });
  sim.reset(clamp(Math.round(stage), 0, stageSize.length - 1));

  const input: Input = { up: 0, down: 0, left: 0, right: 0, slow: false };
  for (let i = 0; i < bytes.length; i += 1) {
    const tick = decodeTick(bytes[i]);
    input.up = tick.input.up;
    input.down = tick.input.down;
    input.left = tick.input.left;
    input.right = tick.input.right;
    input.slow = tick.input.slow;
    if (tick.jump) sim.jump();
    sim.advance(SKIES_STEP, input);
    if (won) return (i + 1) * SKIES_STEP;
  }
  return null;
}

/** 本轮排名：正常完成 → 校验失败 → 未完成（按进度），同组内比用时 / 进度 */
function rankOrder(a: Entry, b: Entry): number {
  const group = (e: Entry) => (e.finished ? (e.invalid ? 1 : 0) : 2);
  const ga = group(a);
  const gb = group(b);
  if (ga !== gb) return ga - gb;
  if (ga === 0) return (a.time ?? Number.POSITIVE_INFINITY) - (b.time ?? Number.POSITIVE_INFINITY);
  return b.progress - a.progress;
}

export class SkiesGame implements PartyGame {
  readonly gameId = "skies" as const;
  phase: SkiesPhase = "countdown";
  outcome?: GameOutcome;

  private entries: Entry[];
  private round = 1;
  private stage = 0;
  private phaseEndsAt: number;
  private startedAt: number | null = null;
  private ending = false;
  /** 有几次有效冲线（单人模式的胜负依据） */
  private completions = 0;
  /** 最近一次 tick/action 的服务端时间，用于没有 now 参数的回调（断线） */
  private clock: number;

  constructor(players: PartyParticipant[], now: number) {
    this.entries = players.slice(0, SKIES_MAX_PLAYERS).map((player) => ({
      player: { ...player },
      progress: 0,
      live: null,
      time: null,
      finished: false,
      invalid: false,
      place: null,
      score: 0,
      eliminated: false,
      droppedAt: null,
    }));
    this.clock = now;
    this.phaseEndsAt = now + SKIES_COUNTDOWN_MS;
  }

  private get active(): Entry[] {
    return this.entries.filter((entry) => !entry.eliminated);
  }

  private entryOf(playerId: string): Entry | undefined {
    return this.entries.find((entry) => entry.player.id === playerId && !entry.eliminated);
  }

  viewFor(playerId: string): SkiesView {
    // 比赛中还没有正式名次，但手机和大屏都需要「我现在第几」，按当前成绩实时排一下
    const livePlace = new Map<string, number>();
    if (this.phase === "race") {
      [...this.active].sort(rankOrder).forEach((entry, index) => {
        livePlace.set(entry.player.id, index + 1);
      });
    }
    const placeOf = (entry: Entry) => entry.place ?? livePlace.get(entry.player.id) ?? null;
    const players: SkiesPlayerView[] = this.entries.map((entry) => ({
      id: entry.player.id,
      name: entry.player.name,
      avatar: { ...entry.player.avatar },
      connected: entry.player.connected,
      progress: entry.progress,
      time: entry.time,
      place: placeOf(entry),
      finished: entry.finished,
      invalid: entry.invalid,
      eliminated: entry.eliminated,
      score: entry.score,
    }));
    const you = this.entries.find((entry) => entry.player.id === playerId);
    return {
      gameId: "skies",
      phase: this.phase,
      round: this.round,
      totalRounds: SKIES_ROUNDS,
      stage: this.stage,
      stageName: names[this.stage],
      stageLength: stageSize[this.stage],
      startedAt: this.startedAt,
      deadline: Number.isFinite(this.phaseEndsAt) ? this.phaseEndsAt : null,
      players,
      you: {
        id: playerId,
        progress: you?.progress ?? 0,
        time: you?.time ?? null,
        place: you ? placeOf(you) : null,
        eliminated: you?.eliminated ?? false,
        score: you?.score ?? 0,
      },
      outcome: this.outcome,
    };
  }

  action(playerId: string, action: PartyGameAction, now: number): boolean {
    this.clock = now;
    if (action.type !== "skies.finish") return false;
    if (this.phase !== "race") return false;
    const entry = this.entryOf(playerId);
    if (!entry || entry.finished) return false;

    const claimed = Number.isFinite(action.time)
      ? clamp(action.time, 0, SKIES_MAX_TICKS * SKIES_STEP)
      : -1;
    const replayed = replay(action.log, this.stage);
    const valid =
      replayed !== null && claimed >= 0 && Math.abs(replayed - claimed) <= SKIES_TOLERANCE_S;

    entry.finished = true;
    entry.invalid = !valid;
    entry.time = valid && replayed !== null ? replayed : null;
    if (valid) this.completions += 1;
    entry.progress = 1;
    entry.live = { s: stageSize[this.stage], x: 0, y: 0 };

    if (this.active.every((item) => item.finished)) this.settle(now);
    return true;
  }

  tick(now: number): boolean {
    this.clock = now;
    if (this.phase === "race") {
      let dropped = false;
      for (const entry of this.entries) {
        if (entry.eliminated || entry.droppedAt === null) continue;
        if (now - entry.droppedAt < SKIES_DROP_GRACE_MS) continue;
        entry.eliminated = true;
        entry.progress = 0;
        dropped = true;
      }
      if (dropped) {
        if (this.active.length <= 1) this.settle(now);
        return true;
      }
    }
    if (this.phase === "countdown" && now >= this.phaseEndsAt) {
      this.phase = "race";
      this.startedAt = now;
      this.phaseEndsAt = now + SKIES_RACE_MS;
      return true;
    }
    if (this.phase === "race" && now >= this.phaseEndsAt) {
      this.settle(now);
      return true;
    }
    if (this.phase === "result" && now >= this.phaseEndsAt) {
      if (this.ending) this.finish();
      else this.nextRound(now);
      return true;
    }
    return false;
  }

  setConnected(playerId: string, connected: boolean): boolean {
    const entry = this.entries.find((item) => item.player.id === playerId);
    if (!entry || entry.player.connected === connected) return false;
    entry.player.connected = connected;
    entry.droppedAt = connected ? null : this.clock;
    return true;
  }

  /** 客户端 10Hz 上报进度；只用于展示，不参与判定 */
  progress(playerId: string, sample: SkiesProgressSample): void {
    if (this.phase !== "race" || sample.round !== this.round) return;
    const entry = this.entryOf(playerId);
    if (!entry || entry.finished) return;
    const length = stageSize[this.stage];
    entry.progress = clamp(sample.s / length, 0, 1);
    entry.live = { s: sample.s, x: sample.x, y: sample.y };
  }

  /** 大屏 / 手机上的实时位置，10Hz */
  frame(): SkiesFrame {
    return {
      round: this.round,
      players: this.entries
        .filter((entry) => !entry.eliminated)
        .map((entry) => ({
          id: entry.player.id,
          s: entry.live?.s ?? 0,
          x: entry.live?.x ?? 0,
          y: entry.live?.y ?? 0,
          finished: entry.finished,
        })),
    };
  }

  private settle(now: number): void {
    if (this.phase !== "race") return;
    const active = this.active;
    const ranked = [...active].sort(rankOrder);
    ranked.forEach((entry, index) => {
      entry.place = index + 1;
      entry.score += active.length - index;
    });

    const hasValid = ranked.some((entry) => entry.finished && !entry.invalid);
    if (this.entries.length > 1 && active.length > 1 && hasValid) {
      const last = ranked[ranked.length - 1];
      if (last && last.place === active.length) last.eliminated = true;
    }

    this.phase = "result";
    this.phaseEndsAt = now + SKIES_RESULT_MS;
    this.ending =
      this.round >= SKIES_ROUNDS ||
      this.active.length === 0 ||
      (this.entries.length > 1 && this.active.length <= 1);
  }

  private nextRound(now: number): void {
    this.round += 1;
    this.stage = (this.round - 1) % stageSize.length;
    for (const entry of this.active) {
      entry.progress = 0;
      entry.live = null;
      entry.time = null;
      entry.finished = false;
      entry.invalid = false;
      entry.place = null;
    }
    this.startedAt = null;
    this.phase = "countdown";
    this.phaseEndsAt = now + SKIES_COUNTDOWN_MS;
  }

  private finish(): void {
    this.phase = "ended";
    this.phaseEndsAt = Number.POSITIVE_INFINITY;
    this.ending = false;
    const active = this.active;
    if (this.entries.length === 1) {
      const only = this.entries[0];
      this.outcome =
        this.completions > 0
          ? { result: "win", winnerIds: [only.player.id] }
          : { result: "lose", winnerIds: [] };
      return;
    }
    if (active.length === 0) {
      this.outcome = { result: "draw", winnerIds: [] };
      return;
    }
    if (active.length === 1) {
      this.outcome = { result: "win", winnerIds: [active[0].player.id] };
      return;
    }
    const best = Math.max(...active.map((entry) => entry.score));
    const top = active.filter((entry) => entry.score === best);
    if (top.length === 1) {
      this.outcome = { result: "win", winnerIds: [top[0].player.id] };
      return;
    }
    const totalTime = (entry: Entry) =>
      entry.time === null ? Number.POSITIVE_INFINITY : entry.time;
    const fastest = top.reduce((a, b) => (totalTime(a) <= totalTime(b) ? a : b));
    const winnerIds = top.filter((entry) => totalTime(entry) === totalTime(fastest));
    this.outcome =
      winnerIds.length === 1
        ? { result: "win", winnerIds: [winnerIds[0].player.id] }
        : { result: "draw", winnerIds: winnerIds.map((entry) => entry.player.id) };
  }
}

export function isSkiesGame(value: PartyGame | null | undefined): value is SkiesGame {
  return value instanceof SkiesGame;
}
