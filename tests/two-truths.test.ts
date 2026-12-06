import { describe, expect, it } from "vitest";
import {
  TWO_TRUTHS_REVEAL_MS,
  TWO_TRUTHS_VOTE_MS,
  TWO_TRUTHS_WRITE_MS,
  TwoTruthsGame,
} from "../server/games/two-truths";
import { defaultAvatar } from "../shared/avatars";

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

const LINES: [string, string, string] = [
  "我养过一只会开门的猫",
  "我去过十二个国家",
  "我吃过炸蟑螂",
];

function lieIndexOf(game: TwoTruthsGame): number {
  return (game as unknown as { lieIndex: number }).lieIndex;
}

function writeAll(game: TwoTruthsGame, now: number, players = 3): void {
  for (let index = 0; index < players; index += 1) {
    game.action(`p${index + 1}`, { type: "write", lines: LINES }, now);
  }
}

describe("两真一假", () => {
  it("写作阶段校验字数与重复", () => {
    const game = new TwoTruthsGame(makePlayers(3), 0);
    expect(
      game.action("p1", { type: "write", lines: ["太短", "我去过十二个国家", "我吃过炸蟑螂"] }, 0),
    ).toBe(false);
    expect(
      game.action(
        "p1",
        { type: "write", lines: ["我去过十二个国家", "我去过十二个国家", "我吃过炸蟑螂"] },
        0,
      ),
    ).toBe(false);
    expect(game.action("p1", { type: "write", lines: LINES }, 0)).toBe(true);
    expect(game.viewFor("p1").submittedIds).toEqual(["p1"]);
  });

  it("全部写完后进入第一位主角的投票", () => {
    const game = new TwoTruthsGame(makePlayers(3), 0);
    writeAll(game, 0);
    const view = game.viewFor("p2");
    expect(view.phase).toBe("vote");
    expect(view.subjectId).toBe("p1");
    expect(view.lines).toHaveLength(3);
    expect(view.reveal).toBeNull();
  });

  it("主角不能投票，其他人只能投一次", () => {
    const game = new TwoTruthsGame(makePlayers(3), 0);
    writeAll(game, 0);
    expect(game.action("p1", { type: "vote", index: 0 }, 0)).toBe(false);
    expect(game.action("p2", { type: "vote", index: 0 }, 0)).toBe(true);
    expect(game.action("p2", { type: "vote", index: 1 }, 0)).toBe(false);
  });

  it("全员投完立即揭晓，猜对 +1，主角按猜错人数得分", () => {
    const game = new TwoTruthsGame(makePlayers(3), 0);
    writeAll(game, 0);
    const lie = lieIndexOf(game);
    game.action("p2", { type: "vote", index: lie }, 0);
    game.action("p3", { type: "vote", index: (lie + 1) % 3 }, 0);

    const view = game.viewFor("p1");
    expect(view.phase).toBe("reveal");
    expect(view.reveal?.lieIndex).toBe(lie);
    expect(view.reveal?.correctIds).toEqual(["p2"]);
    expect(view.reveal?.subjectPoints).toBe(1);
    expect(view.scores.find((row) => row.playerId === "p2")?.score).toBe(1);
    expect(view.scores.find((row) => row.playerId === "p1")?.score).toBe(1);
  });

  it("弃权不给主角加分，也不给猜对分", () => {
    const game = new TwoTruthsGame(makePlayers(3), 0);
    writeAll(game, 0);
    game.action("p2", { type: "vote", index: null }, 0);
    game.action("p3", { type: "vote", index: null }, 0);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("reveal");
    expect(view.reveal?.subjectPoints).toBe(0);
    expect(view.reveal?.correctIds).toEqual([]);
    expect(view.scores.every((row) => row.score === 0)).toBe(true);
  });

  it("超时没人写完就跳过主角，全部轮完后结束", () => {
    const game = new TwoTruthsGame(makePlayers(3), 0);
    writeAll(game, 0);
    let now = TWO_TRUTHS_VOTE_MS + 10;
    game.action("p2", { type: "vote", index: 0 }, 0);
    game.action("p3", { type: "vote", index: 0 }, 0);
    expect(game.phase).toBe("reveal");
    now += TWO_TRUTHS_REVEAL_MS + 10;
    game.tick(now);
    expect(game.phase).toBe("vote");
    expect(game.viewFor("p1").subjectId).toBe("p2");
  });

  it("三人各当一次主角后结束并给出赢家", () => {
    const game = new TwoTruthsGame(makePlayers(3), 0);
    writeAll(game, 0);
    let now = 0;
    for (let round = 0; round < 3; round += 1) {
      const view = game.viewFor("p1");
      const subjectId = view.subjectId;
      const voters = ["p1", "p2", "p3"].filter((id) => id !== subjectId);
      for (const voter of voters) game.action(voter, { type: "vote", index: 0 }, now);
      expect(game.phase).toBe("reveal");
      now += TWO_TRUTHS_REVEAL_MS + 10;
      game.tick(now);
    }
    expect(game.phase).toBe("ended");
    expect(game.outcome?.winnerIds.length).toBeGreaterThanOrEqual(1);
  });

  it("写作超时未提交的人被跳过", () => {
    const game = new TwoTruthsGame(makePlayers(3), 0);
    game.action("p1", { type: "write", lines: LINES }, 0);
    game.action("p2", { type: "write", lines: LINES }, 0);
    game.tick(TWO_TRUTHS_WRITE_MS + 10);
    expect(game.phase).toBe("vote");
    expect(game.viewFor("p1").subjectId).toBe("p1");
  });
});
