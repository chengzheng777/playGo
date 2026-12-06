import { describe, expect, it } from "vitest";
import {
  generateLock,
  LOCKPICK_ATTEMPTS,
  LOCKPICK_STAGES,
  LockpickGame,
} from "../server/games/lockpick";
import { defaultAvatar } from "../shared/avatars";

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

function codeOf(game: LockpickGame): number[] {
  return (game as unknown as { code: number[] }).code.slice();
}

describe("协作开锁", () => {
  it("生成器：4 位密码、每人 2 条不重复线索", () => {
    for (const count of [2, 3, 4]) {
      const { code, clues } = generateLock(count);
      expect(code).toHaveLength(4);
      expect(code.every((digit) => digit >= 0 && digit <= 9)).toBe(true);
      expect(clues).toHaveLength(count * 2);
      expect(new Set(clues).size).toBe(clues.length);
    }
  });

  it("开局每人拿到 2 条线索，看不到别人的", () => {
    const game = new LockpickGame(makePlayers(3), 0);
    const a = game.viewFor("p1");
    const b = game.viewFor("p2");
    expect(a.phase).toBe("playing");
    expect(a.clues).toHaveLength(2);
    expect(b.clues).toHaveLength(2);
    expect(a.clues.join("|")).not.toBe(b.clues.join("|"));
    expect(a.stageIndex).toBe(1);
    expect(a.totalStages).toBe(LOCKPICK_STAGES);
    expect(a.attemptsLeft).toBe(LOCKPICK_ATTEMPTS);
  });

  it("猜错扣一次机会，猜对进入下一关", () => {
    const game = new LockpickGame(makePlayers(2), 0);
    const code = codeOf(game);
    const wrong = code.map((digit) => (digit + 1) % 10);
    game.action("p1", { type: "digits", digits: wrong }, 0);
    expect(game.viewFor("p1").attemptsLeft).toBe(LOCKPICK_ATTEMPTS - 1);
    expect(game.viewFor("p1").lastGuessOk).toBe(false);

    game.action("p2", { type: "digits", digits: code }, 0);
    const view = game.viewFor("p1");
    expect(view.stageIndex).toBe(2);
    expect(view.solvedCount).toBe(1);
    expect(view.attemptsLeft).toBe(LOCKPICK_ATTEMPTS);
  });

  it("3 次用完这关作废、进入下一关", () => {
    const game = new LockpickGame(makePlayers(2), 0);
    const code = codeOf(game);
    const wrong = code.map((digit) => (digit + 1) % 10);
    for (let index = 0; index < LOCKPICK_ATTEMPTS; index += 1) {
      game.action("p1", { type: "digits", digits: wrong }, 0);
    }
    const view = game.viewFor("p1");
    expect(view.stageIndex).toBe(2);
    expect(view.solvedCount).toBe(0);
    expect(view.attemptsLeft).toBe(LOCKPICK_ATTEMPTS);
  });

  it("连过 5 关全队胜利", () => {
    const game = new LockpickGame(makePlayers(2), 0);
    for (let stage = 0; stage < LOCKPICK_STAGES; stage += 1) {
      game.action("p1", { type: "digits", digits: codeOf(game) }, 0);
    }
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("win");
    expect(game.viewFor("p1").solvedCount).toBe(LOCKPICK_STAGES);
  });

  it("五关都失败就输了", () => {
    const game = new LockpickGame(makePlayers(2), 0);
    for (let stage = 0; stage < LOCKPICK_STAGES; stage += 1) {
      const wrong = codeOf(game).map((digit) => (digit + 1) % 10);
      for (let attempt = 0; attempt < LOCKPICK_ATTEMPTS; attempt += 1) {
        game.action("p1", { type: "digits", digits: wrong }, 0);
      }
    }
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("lose");
  });

  it("非法输入被拒绝，不消耗次数", () => {
    const game = new LockpickGame(makePlayers(2), 0);
    expect(game.action("p1", { type: "digits", digits: [1, 2, 3] }, 0)).toBe(false);
    expect(game.action("p1", { type: "digits", digits: [1, 2, 3, 10] }, 0)).toBe(false);
    expect(game.action("p1", { type: "digits", digits: [1.5, 2, 3, 4] }, 0)).toBe(false);
    expect(game.viewFor("p1").attemptsLeft).toBe(LOCKPICK_ATTEMPTS);
  });

  it("12 分钟到点结束", () => {
    const game = new LockpickGame(makePlayers(2), 0);
    game.tick(720_000 + 10);
    expect(game.phase).toBe("ended");
    expect(game.viewFor("p1").outcome?.result).toBe("lose");
  });
});
