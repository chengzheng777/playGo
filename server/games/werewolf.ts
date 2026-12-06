import type {
  GameOutcome,
  PartyGameAction,
  WerewolfAction,
  WerewolfDeathView,
  WerewolfNightStep,
  WerewolfPhase,
  WerewolfRole,
  WerewolfView,
} from "../../shared/protocol";
import { type PartyGame, type PartyParticipant, shuffle } from "./party";

export const WW_NIGHT_MS = 20_000;
export const WW_DAWN_MS = 8_000;
export const WW_HUNTER_MS = 30_000;
export const WW_LAST_WORDS_MS = 30_000;
export const WW_SPEECH_MS = 30_000;
export const WW_VOTE_MS = 30_000;
export const WW_RUNOFF_MS = 20_000;

const NIGHT_ORDER: WerewolfNightStep[] = ["guard", "wolf", "witch", "seer"];

export interface WerewolfConfig {
  wolves: number;
  gods: WerewolfRole[];
  villagers: number;
}

/** 6–12 人的角色配置；不在表里的人数不开局 */
export const WEREWOLF_CONFIGS: Record<number, WerewolfConfig> = {
  6: { wolves: 2, gods: ["seer", "witch"], villagers: 2 },
  7: { wolves: 2, gods: ["seer", "witch", "hunter"], villagers: 2 },
  8: { wolves: 2, gods: ["seer", "witch", "hunter"], villagers: 3 },
  9: { wolves: 3, gods: ["seer", "witch", "hunter"], villagers: 3 },
  10: { wolves: 3, gods: ["seer", "witch", "hunter", "guard"], villagers: 3 },
  11: { wolves: 3, gods: ["seer", "witch", "hunter", "guard"], villagers: 4 },
  12: { wolves: 4, gods: ["seer", "witch", "hunter", "guard"], villagers: 4 },
};

interface Seat extends PartyParticipant {
  number: number;
  role: WerewolfRole;
  alive: boolean;
}

interface NightDeath {
  id: string;
  cause: "wolf" | "poison";
}

/**
 * 021 经典狼人杀 · 服务端权威规则。
 *
 * 夜（守卫 → 狼人 → 女巫 → 预言家）→ 天亮死讯 → 猎人开枪 → 遗言 → 发言 → 投票 → 下一夜；
 * 好人放逐全部狼人获胜，狼人屠边（神全灭或民全灭）获胜。
 */
export class WerewolfGame implements PartyGame {
  readonly gameId = "werewolf" as const;
  phase: WerewolfPhase = "night";
  outcome?: GameOutcome;

  private readonly seats: Seat[];
  private readonly config: WerewolfConfig;
  private day = 0;
  private nightStep: WerewolfNightStep | null = null;
  private phaseEndsAt: number;

  private guardTarget: string | null = null;
  private lastGuardTarget: string | null = null;
  private wolfVotes = new Map<string, string | null>();
  private wolfTarget: string | null = null;
  private witchSaved = false;
  private witchPoison: string | null = null;
  private witchActed = false;
  private saveLeft = 1;
  private poisonLeft = 1;
  private seerCheck: { targetId: string; isWolf: boolean; day: number } | null = null;
  private nightDeaths: NightDeath[] = [];

  private deaths: WerewolfDeathView[] = [];
  private pendingLastWords: string[] = [];

  private hunterId: string | null = null;
  private hunterAfterVote = false;
  private lastWordsQueue: string[] = [];
  private lastWordsAfterVote = false;

  private speechOrder: string[] = [];
  private speakerIndex = 0;

  private votes = new Map<string, string | null>();
  private tally: { playerId: string; votes: number }[] = [];
  private runoffIds: string[] = [];
  private pendingOutcome: GameOutcome | null = null;

  constructor(players: PartyParticipant[], now: number) {
    const config = WEREWOLF_CONFIGS[players.length];
    if (!config) throw new Error("狼人杀只支持 6–12 人");
    this.config = config;
    this.seats = players.map((player, index) => ({
      ...player,
      number: index + 1,
      role: "villager" as WerewolfRole,
      alive: true,
    }));
    this.assignRoles();
    this.phaseEndsAt = now;
    this.startNight(now);
  }

  viewFor(playerId: string): WerewolfView {
    const me = this.seats.find((seat) => seat.id === playerId);
    const isWitch = me?.role === "witch";
    const isWitchTurn = this.phase === "night" && this.nightStep === "witch";
    const isSeer = me?.role === "seer";
    const isGuard = me?.role === "guard";
    const revealAll = this.phase === "ended";

    return {
      gameId: this.gameId,
      phase: this.phase,
      day: this.day,
      nightStep: this.phase === "night" ? this.nightStep : null,
      deadline: this.phaseEndsAt,
      players: this.seats.map((seat) => ({
        id: seat.id,
        number: seat.number,
        name: seat.name,
        avatar: { ...seat.avatar },
        alive: seat.alive,
        connected: seat.connected,
        role: revealAll ? seat.role : undefined,
      })),
      myRole: me?.role,
      myTeam: me ? (me.role === "wolf" ? "wolf" : "good") : undefined,
      teammates:
        me?.role === "wolf"
          ? this.seats
              .filter((seat) => seat.role === "wolf" && seat.id !== me.id)
              .map((seat) => ({ id: seat.id, number: seat.number, name: seat.name }))
          : undefined,
      guardHistory: isGuard ? { lastTargetId: this.lastGuardTarget } : undefined,
      witch: isWitch
        ? {
            save: this.saveLeft,
            poison: this.poisonLeft,
            victimId: isWitchTurn ? (this.wolfTarget ?? undefined) : undefined,
          }
        : undefined,
      seerResult: isSeer && this.seerCheck ? { ...this.seerCheck } : undefined,
      deaths: this.deaths.map((death) => ({ ...death })),
      speakerId: this.currentSpeaker(),
      votedIds: [...this.votes.keys()],
      tally: this.tally.map((row) => ({ ...row })),
      runoffIds: this.phase === "runoff" ? [...this.runoffIds] : undefined,
      reveal: revealAll
        ? this.seats.map((seat) => ({
            playerId: seat.id,
            number: seat.number,
            role: seat.role,
          }))
        : undefined,
      outcome: this.outcome,
    };
  }

  action(playerId: string, action: PartyGameAction, now: number): boolean {
    const me = this.seats.find((seat) => seat.id === playerId);
    if (!me) return false;

    if (this.phase === "night") {
      if (this.nightStep === "guard" && this.isGuard(playerId)) {
        const payload = action as Extract<WerewolfAction, { type: "guard" }>;
        if (payload.type !== "guard" || !me.alive) return false;
        if (payload.targetId !== null) {
          const target = this.seats.find((seat) => seat.id === payload.targetId);
          if (!target?.alive) return false;
          if (payload.targetId === this.lastGuardTarget) return false;
        }
        this.guardTarget = payload.targetId;
        this.advanceStep(now);
        return true;
      }
      if (this.nightStep === "wolf" && me.role === "wolf") {
        const payload = action as Extract<WerewolfAction, { type: "wolf-kill" }>;
        if (payload.type !== "wolf-kill" || !me.alive) return false;
        if (payload.targetId !== null) {
          const target = this.seats.find((seat) => seat.id === payload.targetId);
          if (!target?.alive) return false;
        }
        this.wolfVotes.set(playerId, payload.targetId);
        if (this.wolfVotes.size >= this.aliveWolves().length) {
          this.wolfTarget = this.pickWolfTarget();
          this.advanceStep(now);
        }
        return true;
      }
      if (this.nightStep === "witch" && me.role === "witch") {
        const payload = action as Extract<WerewolfAction, { type: "witch" }>;
        if (payload.type !== "witch" || !me.alive) return false;
        return this.witchAct(payload, now);
      }
      if (this.nightStep === "seer" && me.role === "seer") {
        const payload = action as Extract<WerewolfAction, { type: "seer" }>;
        if (payload.type !== "seer" || !me.alive) return false;
        if (payload.targetId === playerId) return false;
        const target = this.seats.find((seat) => seat.id === payload.targetId);
        if (!target?.alive) return false;
        this.seerCheck = {
          targetId: target.id,
          isWolf: target.role === "wolf",
          day: this.day,
        };
        this.advanceStep(now);
        return true;
      }
      return false;
    }

    if (this.phase === "hunter") {
      if (playerId !== this.hunterId) return false;
      const payload = action as Extract<WerewolfAction, { type: "hunter" }>;
      if (payload.type !== "hunter") return false;
      if (payload.targetId !== null) {
        const target = this.seats.find((seat) => seat.id === payload.targetId);
        if (!target?.alive) return false;
        target.alive = false;
        this.deaths = [...this.deaths, this.deathView(target)];
        const outcome = this.settleOutcome();
        if (outcome) {
          this.endGame(outcome);
          return true;
        }
      }
      this.finishHunter(now);
      return true;
    }

    if (this.phase === "lastWords" || this.phase === "speech") {
      if (action.type !== "next") return false;
      if (playerId !== this.currentSpeaker()) return false;
      this.advanceSpeaker(now);
      return true;
    }

    if (this.phase === "vote" || this.phase === "runoff") {
      const payload = action as Extract<WerewolfAction, { type: "vote" }>;
      if (payload.type !== "vote") return false;
      if (!me.alive) return false;
      if (this.votes.has(playerId)) return false;
      if (payload.targetId !== null) {
        if (payload.targetId === playerId) return false;
        const target = this.seats.find((seat) => seat.id === payload.targetId);
        if (!target?.alive) return false;
        if (this.phase === "runoff" && !this.runoffIds.includes(target.id)) return false;
      }
      this.votes.set(playerId, payload.targetId);
      if (this.votes.size >= this.aliveCount()) this.resolveVote(now);
      return true;
    }

    return false;
  }

  tick(now: number): boolean {
    if (this.phase === "ended" || now < this.phaseEndsAt) return false;
    switch (this.phase) {
      case "night":
        return this.timeoutStep(now);
      case "dawn":
        this.finishDawn(now);
        return true;
      case "hunter":
        this.finishHunter(now);
        return true;
      case "lastWords":
      case "speech":
        this.advanceSpeaker(now);
        return true;
      case "vote":
      case "runoff":
        this.resolveVote(now);
        return true;
      default:
        return false;
    }
  }

  setConnected(playerId: string, connected: boolean): boolean {
    const seat = this.seats.find((item) => item.id === playerId);
    if (!seat || seat.connected === connected) return false;
    seat.connected = connected;
    return true;
  }

  /* ---------------- 开局与夜间 ---------------- */

  private assignRoles(): void {
    const order = shuffle(this.seats.map((_, index) => index));
    let cursor = 0;
    for (let index = 0; index < this.config.wolves; index += 1) {
      this.seats[order[cursor]].role = "wolf";
      cursor += 1;
    }
    for (const role of this.config.gods) {
      this.seats[order[cursor]].role = role;
      cursor += 1;
    }
  }

  private startNight(now: number): void {
    this.day += 1;
    this.phase = "night";
    this.guardTarget = null;
    this.wolfVotes.clear();
    this.wolfTarget = null;
    this.witchSaved = false;
    this.witchPoison = null;
    this.witchActed = false;
    this.nightDeaths = [];
    this.deaths = [];
    this.pendingLastWords = [];
    this.votes.clear();
    this.tally = [];
    this.runoffIds = [];
    this.hunterId = null;
    this.hunterAfterVote = false;
    this.lastWordsQueue = [];
    this.lastWordsAfterVote = false;
    this.speechOrder = [];
    this.speakerIndex = 0;
    this.pendingOutcome = null;
    this.beginStep(null, now);
  }

  private beginStep(from: WerewolfNightStep | null, now: number): void {
    const start = from ? NIGHT_ORDER.indexOf(from) + 1 : 0;
    for (let index = start; index < NIGHT_ORDER.length; index += 1) {
      const step = NIGHT_ORDER[index];
      if (this.stepHasActor(step)) {
        this.nightStep = step;
        this.phase = "night";
        this.phaseEndsAt = now + WW_NIGHT_MS;
        return;
      }
    }
    this.nightStep = null;
    this.resolveNight(now);
  }

  private stepHasActor(step: WerewolfNightStep): boolean {
    if (step === "wolf") return this.aliveWolves().length > 0;
    return this.seats.some((seat) => seat.alive && seat.role === step);
  }

  private isGuard(playerId: string): boolean {
    return this.seats.find((seat) => seat.id === playerId)?.role === "guard";
  }

  private advanceStep(now: number): void {
    this.beginStep(this.nightStep, now);
  }

  private timeoutStep(now: number): boolean {
    if (this.nightStep === "wolf") {
      this.wolfTarget = this.pickWolfTarget();
    }
    if (this.nightStep === "witch" && !this.witchActed) {
      this.witchActed = true;
    }
    this.advanceStep(now);
    return true;
  }

  private pickWolfTarget(): string | null {
    const counts = new Map<string, number>();
    for (const target of this.wolfVotes.values()) {
      if (target === null) continue;
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
    const best = Math.max(0, ...counts.values());
    if (best === 0) return null;
    const leaders = [...counts.entries()].filter(([, count]) => count === best).map(([id]) => id);
    return leaders[Math.floor(Math.random() * leaders.length)];
  }

  private witchAct(payload: Extract<WerewolfAction, { type: "witch" }>, now: number): boolean {
    if (this.witchActed) return false;
    if (payload.action === "save") {
      if (!this.wolfTarget || this.saveLeft <= 0) return false;
      const witch = this.seats.find((seat) => seat.role === "witch");
      if (this.wolfTarget === witch?.id && this.day > 1) return false;
      this.witchSaved = true;
      this.saveLeft -= 1;
      this.witchActed = true;
      this.advanceStep(now);
      return true;
    }
    if (payload.action === "poison") {
      if (this.poisonLeft <= 0) return false;
      const witch = this.seats.find((seat) => seat.role === "witch");
      if (!payload.targetId || payload.targetId === witch?.id) return false;
      const target = this.seats.find((seat) => seat.id === payload.targetId);
      if (!target?.alive) return false;
      this.witchPoison = target.id;
      this.poisonLeft -= 1;
      this.witchActed = true;
      this.advanceStep(now);
      return true;
    }
    this.witchActed = true;
    this.advanceStep(now);
    return true;
  }

  private resolveNight(now: number): void {
    const victim = this.wolfTarget;
    const guarded = victim !== null && victim === this.guardTarget;
    const saved = victim !== null && this.witchSaved;
    const dying = new Map<string, "wolf" | "poison">();
    if (victim) {
      const dies = saved && guarded ? true : !(guarded || saved);
      if (dies) dying.set(victim, "wolf");
    }
    if (this.witchPoison) dying.set(this.witchPoison, "poison");

    this.nightDeaths = [...dying.entries()].map(([id, cause]) => ({ id, cause }));
    for (const [id] of dying) {
      const seat = this.seats.find((item) => item.id === id);
      if (seat) seat.alive = false;
    }

    this.lastGuardTarget = this.guardTarget;
    this.deaths = this.nightDeaths.flatMap((death) => {
      const seat = this.seats.find((item) => item.id === death.id);
      return seat ? [this.deathView(seat)] : [];
    });
    this.pendingOutcome = this.settleOutcome();
    this.phase = "dawn";
    this.nightStep = null;
    this.phaseEndsAt = now + WW_DAWN_MS;
    this.clearNightForDawn();
  }

  /** 天亮后不再需要狼人/女巫的临时状态，但保留本晚死亡用于猎人判定 */
  private clearNightForDawn(): void {
    this.guardTarget = null;
    this.wolfVotes.clear();
    this.witchSaved = false;
    this.witchPoison = null;
    this.witchActed = false;
    this.wolfTarget = null;
  }

  private finishDawn(now: number): void {
    if (this.pendingOutcome) {
      this.endGame(this.pendingOutcome);
      return;
    }
    const hunter = this.nightDeaths.find((death) => death.cause === "wolf");
    const hunterSeat = hunter ? this.seats.find((seat) => seat.id === hunter.id) : undefined;
    if (hunterSeat?.role === "hunter") {
      this.hunterId = hunterSeat.id;
      this.hunterAfterVote = false;
      this.phase = "hunter";
      this.phaseEndsAt = now + WW_HUNTER_MS;
      return;
    }
    this.startLastWords(
      now,
      this.nightDeaths.filter((death) => death.cause !== "poison").map((death) => death.id),
      false,
    );
  }

  private finishHunter(now: number): void {
    const afterVote = this.hunterAfterVote;
    const queue = afterVote
      ? this.pendingLastWords
      : this.nightDeaths.filter((death) => death.cause !== "poison").map((death) => death.id);
    this.hunterId = null;
    this.hunterAfterVote = false;
    this.startLastWords(now, queue, afterVote);
  }

  /* ---------------- 遗言 / 发言 ---------------- */

  private startLastWords(now: number, queue: string[], afterVote: boolean): void {
    this.lastWordsQueue = queue;
    this.lastWordsAfterVote = afterVote;
    if (queue.length === 0) {
      if (afterVote) this.startNight(now);
      else this.startSpeech(now);
      return;
    }
    this.phase = "lastWords";
    this.phaseEndsAt = now + WW_LAST_WORDS_MS;
  }

  private startSpeech(now: number): void {
    const alive = this.seats.filter((seat) => seat.alive).sort((a, b) => a.number - b.number);
    if (alive.length === 0) {
      this.startNight(now);
      return;
    }
    const firstDeath = this.deaths[0]?.number ?? null;
    let offset = 0;
    if (firstDeath !== null) {
      const index = alive.findIndex((seat) => seat.number > firstDeath);
      offset = index === -1 ? 0 : index;
    }
    this.speechOrder = [...alive.slice(offset), ...alive.slice(0, offset)].map((seat) => seat.id);
    this.speakerIndex = 0;
    this.phase = "speech";
    this.phaseEndsAt = now + WW_SPEECH_MS;
  }

  private advanceSpeaker(now: number): void {
    if (this.phase === "lastWords") {
      this.lastWordsQueue.shift();
      if (this.lastWordsQueue.length > 0) {
        this.phaseEndsAt = now + WW_LAST_WORDS_MS;
        return;
      }
      if (this.lastWordsAfterVote) this.startNight(now);
      else this.startSpeech(now);
      return;
    }
    this.speakerIndex += 1;
    if (this.speakerIndex < this.speechOrder.length) {
      this.phaseEndsAt = now + WW_SPEECH_MS;
      return;
    }
    this.startVote(now);
  }

  private currentSpeaker(): string | undefined {
    if (this.phase === "lastWords") return this.lastWordsQueue[0];
    if (this.phase === "speech") return this.speechOrder[this.speakerIndex];
    return undefined;
  }

  /* ---------------- 投票 ---------------- */

  private startVote(now: number): void {
    this.phase = "vote";
    this.votes.clear();
    this.tally = [];
    this.runoffIds = [];
    this.phaseEndsAt = now + WW_VOTE_MS;
  }

  private resolveVote(now: number): void {
    const counts = new Map<string, number>();
    for (const target of this.votes.values()) {
      if (target === null) continue;
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
    const alive = this.seats.filter((seat) => seat.alive);
    this.tally = alive
      .map((seat) => ({ playerId: seat.id, votes: counts.get(seat.id) ?? 0 }))
      .sort((a, b) => b.votes - a.votes);

    const best = this.tally[0]?.votes ?? 0;
    const leaders = this.tally
      .filter((row) => row.votes === best && best > 0)
      .map((row) => row.playerId);

    if (leaders.length === 0) {
      this.startNight(now);
      return;
    }
    if (leaders.length > 1) {
      if (this.phase === "runoff") {
        this.startNight(now);
        return;
      }
      this.phase = "runoff";
      this.runoffIds = leaders;
      this.votes.clear();
      this.tally = [];
      this.phaseEndsAt = now + WW_RUNOFF_MS;
      return;
    }
    this.eliminate(leaders[0], now);
  }

  private eliminate(playerId: string, now: number): void {
    const seat = this.seats.find((item) => item.id === playerId);
    if (!seat) return;
    seat.alive = false;
    this.deaths = [this.deathView(seat)];
    const outcome = this.settleOutcome();
    if (outcome) {
      this.endGame(outcome);
      return;
    }
    if (seat.role === "hunter") {
      this.pendingLastWords = [seat.id];
      this.hunterId = seat.id;
      this.hunterAfterVote = true;
      this.phase = "hunter";
      this.phaseEndsAt = now + WW_HUNTER_MS;
      return;
    }
    this.pendingLastWords = [seat.id];
    this.startLastWords(now, [seat.id], true);
  }

  /* ---------------- 结算 ---------------- */

  private settleOutcome(): GameOutcome | null {
    const alive = this.seats.filter((seat) => seat.alive);
    const wolves = alive.filter((seat) => seat.role === "wolf").length;
    const gods = alive.filter((seat) => seat.role !== "wolf" && seat.role !== "villager").length;
    const villagers = alive.filter((seat) => seat.role === "villager").length;
    if (wolves === 0) {
      return {
        result: "win",
        winnerIds: this.seats.filter((seat) => seat.role !== "wolf").map((seat) => seat.id),
      };
    }
    if (gods === 0 || villagers === 0) {
      return {
        result: "win",
        winnerIds: this.seats.filter((seat) => seat.role === "wolf").map((seat) => seat.id),
      };
    }
    return null;
  }

  private endGame(outcome: GameOutcome): void {
    this.phase = "ended";
    this.pendingOutcome = null;
    this.outcome = outcome;
  }

  private deathView(seat: Seat): WerewolfDeathView {
    return { playerId: seat.id, number: seat.number, name: seat.name };
  }

  private aliveCount(): number {
    return this.seats.filter((seat) => seat.alive).length;
  }

  private aliveWolves(): Seat[] {
    return this.seats.filter((seat) => seat.alive && seat.role === "wolf");
  }
}
