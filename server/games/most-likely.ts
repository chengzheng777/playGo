import type {
  GameOutcome,
  MostLikelyAction,
  MostLikelyPhase,
  MostLikelyView,
  PartyGameAction,
} from "../../shared/protocol";
import { MOST_LIKELY_QUESTIONS } from "./most-likely-questions";
import {
  buildOutcome,
  type PartyGame,
  type PartyParticipant,
  shuffle,
  toPartyPlayerView,
} from "./party";

export const MOST_LIKELY_BASE_ROUNDS = 8;
export const MOST_LIKELY_MAX_OVERTIME = 2;
export const MOST_LIKELY_QUESTION_MS = 4_000;
export const MOST_LIKELY_VOTE_MS = 20_000;
export const MOST_LIKELY_REVEAL_MS = 7_000;

/**
 * 015 谁最可能 · 服务端权威规则。
 *
 * 8 道题，每题：读题 → 匿名投票 → 揭晓。得票最多 +1（并列都加），
 * 8 题后并列第一就加赛，最多加赛 2 题。所有方法都接 now，方便测试。
 */
export class MostLikelyGame implements PartyGame {
  readonly gameId = "most-likely" as const;
  phase: MostLikelyPhase = "question";
  outcome?: GameOutcome;

  private readonly players: PartyParticipant[];
  private readonly scores = new Map<string, number>();
  private readonly votes = new Map<string, string | null>();
  private readonly questions: string[];
  private questionIndex = 0;
  private round = 1;
  private totalRounds = MOST_LIKELY_BASE_ROUNDS;
  private overtime = 0;
  private question = "";
  private phaseEndsAt: number;
  private tally: { playerId: string; votes: number }[] = [];

  constructor(players: PartyParticipant[], now: number) {
    this.players = players.map((player) => ({ ...player }));
    for (const player of this.players) this.scores.set(player.id, 0);
    this.questions = shuffle(MOST_LIKELY_QUESTIONS);
    this.question = this.nextQuestion();
    this.phaseEndsAt = now + MOST_LIKELY_QUESTION_MS;
  }

  viewFor(_playerId: string): MostLikelyView {
    const tallyVisible = this.phase === "reveal" || this.phase === "ended";
    return {
      gameId: this.gameId,
      phase: this.phase,
      roundIndex: this.round,
      totalRounds: this.totalRounds,
      question: this.question,
      deadline: this.phaseEndsAt,
      players: this.players.map(toPartyPlayerView),
      votedIds: [...this.votes.keys()],
      tally: tallyVisible ? this.tally : [],
      scores: this.players
        .map((player) => ({ playerId: player.id, score: this.scores.get(player.id) ?? 0 }))
        .sort((a, b) => b.score - a.score),
      outcome: this.outcome,
    };
  }

  action(playerId: string, action: PartyGameAction, now: number): boolean {
    if (action.type !== "vote") return false;
    if (this.phase !== "vote") return false;
    if (!this.players.some((player) => player.id === playerId)) return false;
    if (this.votes.has(playerId)) return false;

    const vote = action as MostLikelyAction;
    if (vote.targetId !== null) {
      if (vote.targetId === playerId) return false;
      if (!this.players.some((player) => player.id === vote.targetId)) return false;
    }
    this.votes.set(playerId, vote.targetId);
    if (this.votes.size >= this.connectedCount()) this.reveal(now);
    return true;
  }

  tick(now: number): boolean {
    if (now < this.phaseEndsAt) return false;
    if (this.phase === "question") {
      this.phase = "vote";
      this.phaseEndsAt = now + MOST_LIKELY_VOTE_MS;
      return true;
    }
    if (this.phase === "vote") {
      this.reveal(now);
      return true;
    }
    if (this.phase === "reveal") {
      this.nextRound(now);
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

  private nextQuestion(): string {
    const question = this.questions[this.questionIndex % this.questions.length];
    this.questionIndex += 1;
    return question;
  }

  private connectedCount(): number {
    return this.players.filter((player) => player.connected).length;
  }

  private reveal(now: number): void {
    const counts = new Map<string, number>();
    for (const target of this.votes.values()) {
      if (target === null) continue;
      counts.set(target, (counts.get(target) ?? 0) + 1);
    }
    this.tally = this.players
      .map((player) => ({ playerId: player.id, votes: counts.get(player.id) ?? 0 }))
      .sort((a, b) => b.votes - a.votes);

    const best = this.tally[0]?.votes ?? 0;
    if (best > 0) {
      for (const row of this.tally) {
        if (row.votes === best)
          this.scores.set(row.playerId, (this.scores.get(row.playerId) ?? 0) + 1);
      }
    }
    this.phase = "reveal";
    this.phaseEndsAt = now + MOST_LIKELY_REVEAL_MS;
  }

  private nextRound(now: number): void {
    if (this.round >= this.totalRounds) {
      const leaders = this.leaders();
      if (leaders.length > 1 && this.overtime < MOST_LIKELY_MAX_OVERTIME) {
        this.overtime += 1;
        this.totalRounds += 1;
      } else {
        this.phase = "ended";
        this.outcome = buildOutcome(this.scores);
        return;
      }
    }
    this.round += 1;
    this.votes.clear();
    this.tally = [];
    this.question = this.nextQuestion();
    this.phase = "question";
    this.phaseEndsAt = now + MOST_LIKELY_QUESTION_MS;
  }

  private leaders(): string[] {
    let best = 0;
    for (const score of this.scores.values()) best = Math.max(best, score);
    return [...this.scores.entries()]
      .filter(([, score]) => score === best)
      .map(([playerId]) => playerId);
  }
}
