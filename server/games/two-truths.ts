import type {
  GameOutcome,
  PartyGameAction,
  TwoTruthsAction,
  TwoTruthsPhase,
  TwoTruthsView,
} from "../../shared/protocol";
import {
  buildOutcome,
  type PartyGame,
  type PartyParticipant,
  shuffle,
  toPartyPlayerView,
} from "./party";

export const TWO_TRUTHS_WRITE_MS = 90_000;
export const TWO_TRUTHS_VOTE_MS = 30_000;
export const TWO_TRUTHS_REVEAL_MS = 6_000;
export const TWO_TRUTHS_MIN_LINE = 5;
export const TWO_TRUTHS_MAX_LINE = 40;

type Lines = [string, string, string];

/**
 * 017 两真一假 · 服务端权威规则。
 *
 * 每人写两句真话一句假话；按座位轮流当主角，三句打乱后由其他人投票猜假话。
 * 猜对 +1，主角每被一个人猜错 +1；全员猜对时主角 0 分。
 */
export class TwoTruthsGame implements PartyGame {
  readonly gameId = "two-truths" as const;
  phase: TwoTruthsPhase = "write";
  outcome?: GameOutcome;

  private readonly seats: PartyParticipant[];
  private readonly lines = new Map<string, Lines>();
  private readonly scores = new Map<string, number>();
  private subjects: string[] = [];
  private subjectIndex = 0;
  private display: Lines | null = null;
  private lieIndex = -1;
  private votes = new Map<string, number | null>();
  private reveal: TwoTruthsView["reveal"] = null;
  private phaseEndsAt: number;

  constructor(players: PartyParticipant[], now: number) {
    this.seats = players.map((player) => ({ ...player }));
    for (const player of this.seats) this.scores.set(player.id, 0);
    this.phaseEndsAt = now + TWO_TRUTHS_WRITE_MS;
  }

  viewFor(_playerId: string): TwoTruthsView {
    const showLines = this.phase === "vote" || this.phase === "reveal" || this.phase === "ended";
    return {
      gameId: this.gameId,
      phase: this.phase,
      roundIndex: Math.min(this.subjectIndex + 1, this.subjects.length || 1),
      subjectId: this.subjects[this.subjectIndex] ?? null,
      lines: showLines ? this.display : null,
      deadline: this.phaseEndsAt,
      players: this.seats.map(toPartyPlayerView),
      submittedIds: [...this.lines.keys()],
      votedIds: [...this.votes.keys()],
      reveal: this.reveal,
      scores: this.seats
        .map((player) => ({ playerId: player.id, score: this.scores.get(player.id) ?? 0 }))
        .sort((a, b) => b.score - a.score),
      outcome: this.outcome,
    };
  }

  action(playerId: string, action: PartyGameAction, now: number): boolean {
    if (action.type === "write") {
      if (this.phase !== "write") return false;
      if (!this.seats.some((seat) => seat.id === playerId)) return false;
      if (this.lines.has(playerId)) return false;
      const lines = (action as Extract<TwoTruthsAction, { type: "write" }>).lines.map((line) =>
        line.trim(),
      ) as Lines;
      if (
        lines.some((line) => line.length < TWO_TRUTHS_MIN_LINE || line.length > TWO_TRUTHS_MAX_LINE)
      ) {
        return false;
      }
      if (new Set(lines).size !== 3) return false;
      this.lines.set(playerId, lines);
      if (this.lines.size >= this.seats.length) this.startVoting(now);
      return true;
    }

    if (action.type !== "vote") return false;
    if (this.phase !== "vote") return false;
    const subjectId = this.subjects[this.subjectIndex];
    if (!subjectId || playerId === subjectId) return false;
    if (!this.seats.some((seat) => seat.id === playerId)) return false;
    if (this.votes.has(playerId)) return false;
    const vote = (action as Extract<TwoTruthsAction, { type: "vote" }>).index;
    if (vote !== null && (vote < 0 || vote > 2)) return false;
    this.votes.set(playerId, vote);
    if (this.votes.size >= this.voterCount()) this.revealNow(now);
    return true;
  }

  tick(now: number): boolean {
    if (this.phase === "ended" || now < this.phaseEndsAt) return false;
    if (this.phase === "write") {
      this.startVoting(now);
      return true;
    }
    if (this.phase === "vote") {
      this.revealNow(now);
      return true;
    }
    if (this.phase === "reveal") {
      this.advance(now);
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

  private voterCount(): number {
    return this.seats.length - 1;
  }

  private startVoting(now: number): void {
    this.subjects = this.seats.filter((seat) => this.lines.has(seat.id)).map((seat) => seat.id);
    this.subjectIndex = 0;
    this.reveal = null;
    if (this.subjects.length === 0) {
      this.phase = "ended";
      this.outcome = buildOutcome(this.scores);
      return;
    }
    this.beginSubject(now);
  }

  private beginSubject(now: number): void {
    const subjectId = this.subjects[this.subjectIndex];
    const lines = this.lines.get(subjectId);
    if (!lines) {
      this.advance(now);
      return;
    }
    const tagged = lines.map((text, index) => ({ text, index }));
    const mixed = shuffle(tagged);
    this.display = mixed.map((item) => item.text) as Lines;
    this.lieIndex = mixed.findIndex((item) => item.index === 2);
    this.votes.clear();
    this.reveal = null;
    this.phase = "vote";
    this.phaseEndsAt = now + TWO_TRUTHS_VOTE_MS;
  }

  private revealNow(now: number): void {
    const counts = [0, 0, 0];
    const correctIds: string[] = [];
    let subjectPoints = 0;
    for (const [voterId, index] of this.votes) {
      if (index === null) continue;
      counts[index] += 1;
      if (index === this.lieIndex) correctIds.push(voterId);
      else subjectPoints += 1;
    }

    for (const id of correctIds) this.scores.set(id, (this.scores.get(id) ?? 0) + 1);
    const subjectId = this.subjects[this.subjectIndex];
    this.scores.set(subjectId, (this.scores.get(subjectId) ?? 0) + subjectPoints);

    this.reveal = {
      lieIndex: this.lieIndex,
      votes: counts,
      subjectPoints,
      correctIds,
    };
    this.phase = "reveal";
    this.phaseEndsAt = now + TWO_TRUTHS_REVEAL_MS;
  }

  private advance(now: number): void {
    this.subjectIndex += 1;
    if (this.subjectIndex >= this.subjects.length) {
      this.phase = "ended";
      this.outcome = buildOutcome(this.scores);
      return;
    }
    this.beginSubject(now);
  }
}
