import type { GameOutcome, LockpickView, PartyGameAction } from "../../shared/protocol";
import { type PartyGame, type PartyParticipant, shuffle, toPartyPlayerView } from "./party";

export const LOCKPICK_STAGES = 5;
export const LOCKPICK_TOTAL_SECONDS = 720;
export const LOCKPICK_ATTEMPTS = 3;

interface Clue {
  text: string;
  weight: number;
  test: (code: number[]) => boolean;
}

const ALL_CODES: number[][] = (() => {
  const codes: number[][] = [];
  for (let a = 0; a < 10; a += 1) {
    for (let b = 0; b < 10; b += 1) {
      for (let c = 0; c < 10; c += 1) {
        for (let d = 0; d < 10; d += 1) codes.push([a, b, c, d]);
      }
    }
  }
  return codes;
})();

function randomCode(): number[] {
  return Array.from({ length: 4 }, () => Math.floor(Math.random() * 10));
}

function buildPool(code: number[]): Clue[] {
  const pool: Clue[] = [];
  for (let i = 0; i < 4; i += 1) {
    for (let d = 0; d < 10; d += 1) {
      pool.push({ text: `第 ${i + 1} 位是 ${d}`, weight: 5, test: (value) => value[i] === d });
    }
    for (let d = 0; d < 9; d += 1) {
      pool.push({ text: `第 ${i + 1} 位大于 ${d}`, weight: 2, test: (value) => value[i] > d });
      pool.push({
        text: `第 ${i + 1} 位小于 ${d + 1}`,
        weight: 2,
        test: (value) => value[i] < d + 1,
      });
    }
    pool.push({ text: `第 ${i + 1} 位是奇数`, weight: 1, test: (value) => value[i] % 2 === 1 });
    pool.push({ text: `第 ${i + 1} 位是偶数`, weight: 1, test: (value) => value[i] % 2 === 0 });
  }
  for (let d = 0; d < 10; d += 1) {
    pool.push({ text: `密码里没有 ${d}`, weight: 1, test: (value) => !value.includes(d) });
  }
  for (let i = 0; i < 4; i += 1) {
    for (let j = i + 1; j < 4; j += 1) {
      for (let sum = 0; sum <= 18; sum += 1) {
        pool.push({
          text: `第 ${i + 1} 位 + 第 ${j + 1} 位 = ${sum}`,
          weight: 3,
          test: (value) => value[i] + value[j] === sum,
        });
      }
      for (let diff = 1; diff <= 9; diff += 1) {
        pool.push({
          text: `第 ${j + 1} 位比第 ${i + 1} 位大 ${diff}`,
          weight: 3,
          test: (value) => value[j] - value[i] === diff,
        });
      }
    }
  }
  return pool.filter((clue) => clue.test(code));
}

/**
 * 生成一关：一个 4 位密码 + 恰好 playerCount×2 条线索，保证唯一解。
 * 先挑「信息量最大」的真线索，直到候选集只剩一个解，再补齐到每人 2 条。
 */
export function generateLock(playerCount: number): { code: number[]; clues: string[] } {
  const target = Math.max(4, playerCount * 2);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const code = randomCode();
    const pool = shuffle(buildPool(code)).sort((a, b) => b.weight - a.weight);
    const chosen: Clue[] = [];
    let candidates = ALL_CODES;
    while (candidates.length > 1 && chosen.length < target) {
      const next = pool[chosen.length];
      if (!next) break;
      chosen.push(next);
      candidates = candidates.filter((value) => next.test(value));
    }
    if (candidates.length !== 1) continue;

    const texts = chosen.map((clue) => clue.text);
    let cursor = chosen.length;
    while (texts.length < target && cursor < pool.length) {
      const extra = pool[cursor];
      cursor += 1;
      if (!texts.includes(extra.text)) texts.push(extra.text);
    }
    if (texts.length < target) continue;
    return { code, clues: texts };
  }

  // 极端情况下的兜底：先给四位数字（保证唯一解），再用其它真线索补到每人 2 条
  const code = randomCode();
  const clues = [0, 1, 2, 3].map((index) => `第 ${index + 1} 位是 ${code[index]}`);
  for (const clue of buildPool(code)) {
    if (clues.length >= target) break;
    if (!clues.includes(clue.text)) clues.push(clue.text);
  }
  return { code, clues: clues.slice(0, target) };
}

/**
 * 022 协作开锁 · 服务端权威规则。
 *
 * 5 关，每关一个 4 位密码；每人 2 条线索（只发给本人），线索组合保证唯一解。
 * 每关 3 次提交机会，用完这关作废、进入下一关；12 分钟总倒计时。
 */
export class LockpickGame implements PartyGame {
  readonly gameId = "lockpick" as const;
  phase: "playing" | "ended" = "playing";
  outcome?: GameOutcome;

  private readonly players: PartyParticipant[];
  private stageIndex = 0;
  private code: number[] = [];
  private clues = new Map<string, string[]>();
  private attemptsLeft = LOCKPICK_ATTEMPTS;
  private lastGuess: number[] | null = null;
  private lastGuessOk: boolean | null = null;
  private solvedCount = 0;
  private readonly deadline: number;

  constructor(players: PartyParticipant[], now: number) {
    this.players = players.map((player) => ({ ...player }));
    this.deadline = now + LOCKPICK_TOTAL_SECONDS * 1000;
    this.startStage();
  }

  viewFor(playerId: string): LockpickView {
    return {
      gameId: this.gameId,
      phase: this.phase,
      stageIndex: Math.min(this.stageIndex + 1, LOCKPICK_STAGES),
      totalStages: LOCKPICK_STAGES,
      deadline: this.deadline,
      players: this.players.map(toPartyPlayerView),
      clues: [...(this.clues.get(playerId) ?? [])],
      attemptsLeft: this.attemptsLeft,
      lastGuess: this.lastGuess ? [...this.lastGuess] : null,
      lastGuessOk: this.lastGuessOk,
      solvedCount: this.solvedCount,
      outcome: this.outcome,
    };
  }

  action(playerId: string, action: PartyGameAction, _now: number): boolean {
    if (this.phase !== "playing") return false;
    if (action.type !== "digits") return false;
    if (!this.players.some((player) => player.id === playerId)) return false;
    const digits = (action as { digits: number[] }).digits;
    if (digits.length !== 4) return false;
    if (digits.some((digit) => !Number.isInteger(digit) || digit < 0 || digit > 9)) return false;

    this.lastGuess = [...digits];
    if (digits.every((digit, index) => digit === this.code[index])) {
      this.lastGuessOk = true;
      this.solvedCount += 1;
      this.stageIndex += 1;
      if (this.stageIndex >= LOCKPICK_STAGES) {
        this.finish({ result: "win", winnerIds: this.players.map((player) => player.id) });
        return true;
      }
      this.startStage();
      return true;
    }

    this.lastGuessOk = false;
    this.attemptsLeft -= 1;
    if (this.attemptsLeft <= 0) {
      this.stageIndex += 1;
      if (this.stageIndex >= LOCKPICK_STAGES) {
        this.finish({ result: "lose", winnerIds: [] });
        return true;
      }
      this.startStage();
    }
    return true;
  }

  tick(now: number): boolean {
    if (this.phase !== "playing" || now < this.deadline) return false;
    this.finish({ result: this.solvedCount >= LOCKPICK_STAGES ? "win" : "lose", winnerIds: [] });
    return true;
  }

  setConnected(playerId: string, connected: boolean): boolean {
    const player = this.players.find((item) => item.id === playerId);
    if (!player || player.connected === connected) return false;
    player.connected = connected;
    return true;
  }

  private startStage(): void {
    const { code, clues } = generateLock(this.players.length);
    this.code = code;
    this.attemptsLeft = LOCKPICK_ATTEMPTS;
    this.lastGuess = null;
    this.lastGuessOk = null;
    this.clues = new Map();
    clues.forEach((clue, index) => {
      const player = this.players[index % this.players.length];
      const list = this.clues.get(player.id) ?? [];
      list.push(clue);
      this.clues.set(player.id, list);
    });
  }

  private finish(outcome: GameOutcome): void {
    this.phase = "ended";
    this.outcome = outcome;
  }
}
