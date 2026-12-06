import type {
  GameOutcome,
  PartyGameAction,
  UndercoverAction,
  UndercoverPhase,
  UndercoverRole,
  UndercoverView,
} from "../../shared/protocol";
import {
  type PartyGame,
  type PartyParticipant,
  pickOne,
  shuffle,
  toPartyPlayerView,
} from "./party";
import { UNDERCOVER_PAIRS } from "./undercover-words";

export const UNDERCOVER_WORD_MS = 8_000;
export const UNDERCOVER_DESCRIBE_MS = 20_000;
export const UNDERCOVER_VOTE_MS = 30_000;
export const UNDERCOVER_RUNOFF_MS = 15_000;
export const UNDERCOVER_TALLY_MS = 6_000;
export const UNDERCOVER_MAX_EMPTY_ROUNDS = 2;

interface Seat extends PartyParticipant {
  alive: boolean;
  role: UndercoverRole;
  word: string;
}

/**
 * 016 谁是卧底 · 服务端权威规则。
 *
 * 发词时不告诉任何人身份：卧底自己也不知道。描述阶段只做轮转计时（现场说话），
 * 投票同时提交、统一揭晓；平票加投一次，仍平票本轮无人出局。
 */
export class UndercoverGame implements PartyGame {
  readonly gameId = "undercover" as const;
  phase: UndercoverPhase = "word";
  outcome?: GameOutcome;

  private readonly seats: Seat[];
  private round = 1;
  private speakerId: string | null = null;
  private phaseEndsAt: number;
  private order: Seat[] = [];
  private speakerIndex = 0;
  private startSeat = 0;
  private votes = new Map<string, string | null>();
  private tally: { playerId: string; votes: number }[] = [];
  private runoffIds: string[] = [];
  private eliminated: UndercoverView["eliminated"] = null;
  private tieRounds = 0;
  private pendingOutcome: GameOutcome | undefined;

  constructor(players: PartyParticipant[], now: number) {
    const undercoverCount = players.length <= 5 ? 1 : 2;
    const pair = pickOne(UNDERCOVER_PAIRS);
    const [civilianWord, undercoverWord] =
      Math.random() < 0.5 ? [pair[0], pair[1]] : [pair[1], pair[0]];
    const undercoverSet = new Set(
      shuffle(players.map((_, index) => index)).slice(0, undercoverCount),
    );
    this.seats = players.map((player, index) => ({
      ...player,
      alive: true,
      role: undercoverSet.has(index) ? "undercover" : "civilian",
      word: undercoverSet.has(index) ? undercoverWord : civilianWord,
    }));
    this.startSeat = Math.floor(Math.random() * this.seats.length);
    this.phaseEndsAt = now + UNDERCOVER_WORD_MS;
  }

  viewFor(playerId: string): UndercoverView {
    const me = this.seats.find((seat) => seat.id === playerId);
    const revealAll = this.phase === "ended";
    return {
      gameId: this.gameId,
      phase: this.phase,
      round: this.round,
      speakerId: this.phase === "describe" ? this.speakerId : null,
      deadline: this.phaseEndsAt,
      players: this.seats.map((seat) => {
        const revealed = revealAll || !seat.alive;
        return {
          ...toPartyPlayerView(seat),
          alive: seat.alive,
          role: revealed ? seat.role : undefined,
          word: revealed ? seat.word : undefined,
        };
      }),
      myWord: me?.alive ? me.word : undefined,
      votedIds: [...this.votes.keys()],
      tally: this.tally,
      runoffIds: this.phase === "runoff" ? this.runoffIds : undefined,
      eliminated: this.eliminated,
      outcome: this.outcome,
    };
  }

  action(playerId: string, action: PartyGameAction, now: number): boolean {
    if (action.type === "next") {
      if (this.phase !== "describe" || this.speakerId !== playerId) return false;
      this.advanceSpeaker(now);
      return true;
    }
    if (action.type !== "vote") return false;
    if (this.phase !== "vote" && this.phase !== "runoff") return false;

    const me = this.seats.find((seat) => seat.id === playerId);
    if (!me?.alive) return false;
    if (this.votes.has(playerId)) return false;

    const vote = action as Extract<UndercoverAction, { type: "vote" }>;
    if (vote.targetId !== null) {
      if (vote.targetId === playerId) return false;
      const target = this.seats.find((seat) => seat.id === vote.targetId);
      if (!target?.alive) return false;
      if (this.phase === "runoff" && !this.runoffIds.includes(vote.targetId)) return false;
    }
    this.votes.set(playerId, vote.targetId);
    if (this.votes.size >= this.aliveCount()) this.resolve(now);
    return true;
  }

  tick(now: number): boolean {
    if (this.phase === "ended" || now < this.phaseEndsAt) return false;
    if (this.phase === "word") {
      this.phase = "describe";
      this.startDescribing(now);
      return true;
    }
    if (this.phase === "describe") {
      this.advanceSpeaker(now);
      return true;
    }
    if (this.phase === "vote" || this.phase === "runoff") {
      this.resolve(now);
      return true;
    }
    if (this.phase === "tally") {
      if (this.pendingOutcome) {
        this.phase = "ended";
        this.outcome = this.pendingOutcome;
        return true;
      }
      this.nextRound(now);
      return true;
    }
    return false;
  }

  setConnected(playerId: string, connected: boolean): boolean {
    const seat = this.seats.find((item) => item.id === playerId);
    if (!seat || seat.connected === connected) return false;
    seat.connected = connected;
    return true;
  }

  private aliveCount(): number {
    return this.seats.filter((seat) => seat.alive).length;
  }

  private startDescribing(now: number): void {
    this.order = this.buildOrder();
    this.speakerIndex = 0;
    this.speakerId = this.order[0]?.id ?? null;
    this.phaseEndsAt = now + UNDERCOVER_DESCRIBE_MS;
  }

  private buildOrder(): Seat[] {
    const alive = this.seats.filter((seat) => seat.alive);
    const startIndex = alive.findIndex(
      (seat) => this.seats.indexOf(seat) > this.startSeat && seat.alive,
    );
    const offset = startIndex === -1 ? 0 : startIndex;
    return [...alive.slice(offset), ...alive.slice(0, offset)];
  }

  private advanceSpeaker(now: number): void {
    this.speakerIndex += 1;
    const next = this.order[this.speakerIndex];
    if (next) {
      this.speakerId = next.id;
      this.phaseEndsAt = now + UNDERCOVER_DESCRIBE_MS;
      return;
    }
    this.speakerId = null;
    this.phase = "vote";
    this.votes.clear();
    this.tally = [];
    this.phaseEndsAt = now + UNDERCOVER_VOTE_MS;
  }

  private resolve(now: number): void {
    const counts = new Map<string, number>();
    for (const target of this.votes.values()) {
      if (target === null) continue;
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
    this.tally = this.seats
      .filter((seat) => seat.alive)
      .map((seat) => ({ playerId: seat.id, votes: counts.get(seat.id) ?? 0 }))
      .sort((a, b) => b.votes - a.votes);

    const best = this.tally[0]?.votes ?? 0;
    const leaders = this.tally
      .filter((row) => row.votes === best && best > 0)
      .map((row) => row.playerId);

    if (leaders.length === 0) {
      this.endRoundWithoutElimination(now);
      return;
    }

    if (leaders.length > 1 && this.phase !== "runoff") {
      this.phase = "runoff";
      this.runoffIds = leaders;
      this.votes.clear();
      this.tally = [];
      this.phaseEndsAt = now + UNDERCOVER_RUNOFF_MS;
      return;
    }

    if (leaders.length > 1) {
      this.endRoundWithoutElimination(now);
      return;
    }

    const eliminatedId = leaders[0];
    const seat = this.seats.find((item) => item.id === eliminatedId);
    if (!seat) return;
    seat.alive = false;
    this.eliminated = {
      playerId: seat.id,
      name: seat.name,
      role: seat.role,
      word: seat.word,
    };
    this.startSeat = this.seats.indexOf(seat);
    this.tieRounds = 0;
    this.votes.clear();
    this.tally = [];
    this.phase = "tally";
    this.phaseEndsAt = now + UNDERCOVER_TALLY_MS;
    this.pendingOutcome = this.checkOutcome();
  }

  private endRoundWithoutElimination(now: number): void {
    this.tieRounds += 1;
    this.votes.clear();
    this.tally = [];
    this.eliminated = null;
    this.phase = "tally";
    this.phaseEndsAt = now + UNDERCOVER_TALLY_MS;
    this.pendingOutcome =
      this.tieRounds >= UNDERCOVER_MAX_EMPTY_ROUNDS ? this.undercoverWin() : this.checkOutcome();
  }

  private checkOutcome(): GameOutcome | undefined {
    const alive = this.seats.filter((seat) => seat.alive);
    const aliveUndercover = alive.filter((seat) => seat.role === "undercover");
    if (aliveUndercover.length === 0) {
      return {
        result: "win",
        winnerIds: this.seats.filter((seat) => seat.role === "civilian").map((seat) => seat.id),
      };
    }
    if (alive.length <= 2) return this.undercoverWin();
    return undefined;
  }

  private undercoverWin(): GameOutcome {
    return {
      result: "win",
      winnerIds: this.seats.filter((seat) => seat.role === "undercover").map((seat) => seat.id),
    };
  }

  private nextRound(now: number): void {
    this.round += 1;
    this.eliminated = null;
    this.pendingOutcome = undefined;
    this.phase = "describe";
    this.startDescribing(now);
  }
}
