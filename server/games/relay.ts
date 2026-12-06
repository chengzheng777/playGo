import type {
  DrawPoint,
  DrawStroke,
  GameOutcome,
  PartyGameAction,
  RelayAction,
  RelayChain,
  RelayNode,
  RelayPhase,
  RelayPrompt,
  RelayView,
} from "../../shared/protocol";
import { DRAW_WORDS } from "./draw-words";
import { type PartyGame, type PartyParticipant, pickOne, toPartyPlayerView } from "./party";

export const RELAY_WRITE_MS = 60_000;
export const RELAY_DRAW_MS = 35_000;
export const RELAY_GUESS_MS = 20_000;
export const RELAY_REVEAL_CHAIN_MS = 2_500;
export const RELAY_VOTE_MS = 30_000;
export const RELAY_MAX_STEPS = 5;
export const RELAY_MAX_POINTS = 2_000;
export const RELAY_MAX_STROKES = 80;

type StepSubmission = { kind: "draw"; strokes: DrawStroke[] } | { kind: "guess"; text: string };

/**
 * 014 传画接龙 · 服务端权威规则。
 *
 * 每人一条链：第 0 步画自己的词，之后画 / 猜交替；第 s 步由「链主人 + s」的人处理。
 * 每人只看得到自己当前那一环的上一手，看不到整条链；全部步数走完后逐条揭晓、投票选最搞笑。
 */
export class RelayGame implements PartyGame {
  readonly gameId = "relay" as const;
  phase: RelayPhase = "write";
  outcome?: GameOutcome;

  private readonly seats: PartyParticipant[];
  private readonly chains: RelayChain[];
  private readonly totalSteps: number;
  private stepIndex = 0;
  private deadline: number;
  private words = new Map<string, string>();
  private submitted = new Map<string, StepSubmission>();
  private buffers = new Map<string, DrawStroke[]>();
  private revealIndex = 0;
  private votes = new Map<string, string>();

  constructor(players: PartyParticipant[], now: number) {
    this.seats = players.map((player) => ({ ...player }));
    this.totalSteps = Math.min(this.seats.length, RELAY_MAX_STEPS);
    this.chains = this.seats.map((seat, index) => ({
      id: `c${index}`,
      ownerId: seat.id,
      nodes: [{ kind: "word" as const, ownerId: seat.id }],
    }));
    this.deadline = now + RELAY_WRITE_MS;
  }

  viewFor(playerId: string): RelayView {
    const base = {
      gameId: this.gameId,
      phase: this.phase,
      stepIndex: this.stepIndex,
      totalSteps: this.totalSteps,
      players: this.seats.map(toPartyPlayerView),
      deadline: this.deadline,
      submittedIds: this.phase === "step" ? [...this.submitted.keys()] : [],
      votedIds: [...this.votes.keys()],
      revealIndex: this.revealIndex,
      chainCount: this.chains.length,
    };

    if (this.phase === "write") {
      return { ...base, task: null, prompt: null, reveal: null, voteTally: [] };
    }

    if (this.phase === "step") {
      const playerIndex = this.seats.findIndex((seat) => seat.id === playerId);
      const chainIndex =
        (((playerIndex - this.stepIndex) % this.chains.length) + this.chains.length) %
        this.chains.length;
      const chain = this.chains[chainIndex];
      const last = chain.nodes[chain.nodes.length - 1];
      return {
        ...base,
        task: this.task,
        prompt: last ? this.promptOf(last) : null,
        reveal: null,
        voteTally: [],
      };
    }

    const chains = this.chains.map((chain) => ({
      id: chain.id,
      ownerId: chain.ownerId,
      nodes: chain.nodes.map((node) => ({ ...node })),
    }));

    if (this.phase === "reveal") {
      return {
        ...base,
        task: null,
        prompt: null,
        reveal: chains[this.revealIndex] ?? null,
        chains,
        voteTally: [],
      };
    }

    return {
      ...base,
      task: null,
      prompt: null,
      reveal: null,
      chains,
      voteTally: this.tally(),
    };
  }

  action(playerId: string, action: PartyGameAction, now: number): boolean {
    if (action.type === "word") {
      if (this.phase !== "write") return false;
      if (!this.seats.some((seat) => seat.id === playerId)) return false;
      if (this.words.has(playerId)) return false;
      const text = (action as Extract<RelayAction, { type: "word" }>).text.trim();
      if (text.length < 1 || text.length > 12) return false;
      this.words.set(playerId, text);
      if (this.words.size >= this.seats.length) this.startSteps(now);
      return true;
    }

    if (action.type === "stroke") {
      if (this.phase !== "step" || this.task !== "draw") return false;
      if (!this.myChain(playerId)) return false;
      const stroke = action as Extract<RelayAction, { type: "stroke" }>;
      if (!this.acceptStroke(playerId, stroke)) return false;
      return true;
    }

    if (action.type === "submit") {
      if (this.phase !== "step" || this.task !== "draw") return false;
      if (!this.myChain(playerId)) return false;
      if (this.submitted.has(playerId)) return false;
      const strokes = this.buffers.get(playerId) ?? [];
      if (strokes.length === 0) return false;
      this.submitted.set(playerId, { kind: "draw", strokes });
      if (this.submitted.size >= this.seats.length) this.finishStep(now);
      return true;
    }

    if (action.type === "guess") {
      if (this.phase !== "step" || this.task !== "guess") return false;
      if (!this.myChain(playerId)) return false;
      if (this.submitted.has(playerId)) return false;
      const text = (action as Extract<RelayAction, { type: "guess" }>).text.trim();
      if (text.length < 1 || text.length > 20) return false;
      this.submitted.set(playerId, { kind: "guess", text });
      if (this.submitted.size >= this.seats.length) this.finishStep(now);
      return true;
    }

    if (action.type === "vote") {
      if (this.phase !== "vote") return false;
      if (!this.seats.some((seat) => seat.id === playerId)) return false;
      if (this.votes.has(playerId)) return false;
      const chainId = (action as Extract<RelayAction, { type: "vote" }>).chainId;
      const chain = this.chains.find((item) => item.id === chainId);
      if (!chain) return false;
      if (chain.ownerId === playerId) return false;
      this.votes.set(playerId, chainId);
      if (this.votes.size >= this.seats.length) this.finishVote();
      return true;
    }

    return false;
  }

  tick(now: number): boolean {
    if (this.phase === "ended" || now < this.deadline) return false;
    if (this.phase === "write") {
      this.startSteps(now);
      return true;
    }
    if (this.phase === "step") {
      this.finishStep(now);
      return true;
    }
    if (this.phase === "reveal") {
      this.revealIndex += 1;
      if (this.revealIndex >= this.chains.length) {
        this.phase = "vote";
        this.deadline = now + RELAY_VOTE_MS;
      } else {
        this.deadline = now + RELAY_REVEAL_CHAIN_MS;
      }
      return true;
    }
    if (this.phase === "vote") {
      this.finishVote();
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

  private get task(): "draw" | "guess" {
    return this.stepIndex % 2 === 0 ? "draw" : "guess";
  }

  private promptOf(node: RelayNode): RelayPrompt {
    if (node.kind === "draw") {
      return { kind: "draw", strokes: (node.strokes ?? []).map((stroke) => ({ ...stroke })) };
    }
    return { kind: "word", text: node.text ?? "" };
  }

  private myChain(playerId: string): RelayChain | null {
    const playerIndex = this.seats.findIndex((seat) => seat.id === playerId);
    if (playerIndex < 0) return null;
    const chainIndex =
      (((playerIndex - this.stepIndex) % this.chains.length) + this.chains.length) %
      this.chains.length;
    return this.chains[chainIndex];
  }

  private acceptStroke(
    playerId: string,
    stroke: Extract<RelayAction, { type: "stroke" }>,
  ): boolean {
    const points: DrawPoint[] = stroke.points;
    if (points.length === 0 || points.length > 200) return false;
    if (!/^#[0-9a-fA-F]{6}$/.test(stroke.color)) return false;
    if (stroke.width < 1 || stroke.width > 24) return false;

    const strokes = this.buffers.get(playerId) ?? [];
    const totalPoints = strokes.reduce((sum, item) => sum + item.points.length, 0);
    if (totalPoints + points.length > RELAY_MAX_POINTS) return false;

    if (stroke.start) {
      if (strokes.length >= RELAY_MAX_STROKES) return false;
      strokes.push({
        id: stroke.strokeId,
        color: stroke.color,
        width: stroke.width,
        points: points.map((point) => ({ x: point.x, y: point.y })),
      });
    } else {
      const last = [...strokes].reverse().find((item) => item.id === stroke.strokeId);
      if (!last) return false;
      last.points.push(...points.map((point) => ({ x: point.x, y: point.y })));
    }
    this.buffers.set(playerId, strokes);
    return true;
  }

  private startSteps(now: number): void {
    for (const seat of this.seats) {
      const word = this.words.get(seat.id) ?? pickOne(DRAW_WORDS);
      this.words.set(seat.id, word);
    }
    this.chains.forEach((chain) => {
      chain.nodes = [{ kind: "word", ownerId: chain.ownerId, text: this.words.get(chain.ownerId) }];
    });
    this.stepIndex = 0;
    this.phase = "step";
    this.deadline = now + (this.task === "draw" ? RELAY_DRAW_MS : RELAY_GUESS_MS);
  }

  private finishStep(now: number): void {
    this.chains.forEach((chain, chainIndex) => {
      const holder = this.seats[(chainIndex + this.stepIndex) % this.seats.length];
      const submission = this.submitted.get(holder.id);
      if (this.task === "draw") {
        const strokes = submission?.kind === "draw" ? (this.buffers.get(holder.id) ?? []) : [];
        chain.nodes.push({
          kind: "draw",
          ownerId: holder.id,
          strokes,
          timeout: !submission,
        });
      } else {
        chain.nodes.push({
          kind: "guess",
          ownerId: holder.id,
          text: submission?.kind === "guess" ? submission.text : "（没猜出来）",
          timeout: !submission,
        });
      }
    });

    this.submitted.clear();
    this.buffers.clear();
    this.stepIndex += 1;
    if (this.stepIndex >= this.totalSteps) {
      this.phase = "reveal";
      this.revealIndex = 0;
      this.deadline = now + RELAY_REVEAL_CHAIN_MS;
      return;
    }
    this.deadline = now + (this.task === "draw" ? RELAY_DRAW_MS : RELAY_GUESS_MS);
  }

  private tally(): { chainId: string; votes: number }[] {
    const counts = new Map<string, number>();
    for (const chainId of this.votes.values()) {
      counts.set(chainId, (counts.get(chainId) ?? 0) + 1);
    }
    return this.chains
      .map((chain) => ({ chainId: chain.id, votes: counts.get(chain.id) ?? 0 }))
      .sort((a, b) => b.votes - a.votes);
  }

  private finishVote(): void {
    const tally = this.tally();
    const best = tally[0]?.votes ?? 0;
    const winners =
      best > 0
        ? tally
            .filter((row) => row.votes === best)
            .map((row) => this.chains.find((chain) => chain.id === row.chainId)?.ownerId)
            .filter((id): id is string => Boolean(id))
        : [];
    this.phase = "ended";
    this.outcome =
      winners.length === 0
        ? { result: "draw", winnerIds: [] }
        : { result: winners.length === 1 ? "win" : "draw", winnerIds: winners };
  }
}
