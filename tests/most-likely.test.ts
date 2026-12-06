import { describe, expect, it } from "vitest";
import {
  MOST_LIKELY_MAX_OVERTIME,
  MOST_LIKELY_QUESTION_MS,
  MOST_LIKELY_REVEAL_MS,
  MOST_LIKELY_VOTE_MS,
  MostLikelyGame,
} from "../server/games/most-likely";
import { defaultAvatar } from "../shared/avatars";

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

const players = makePlayers(4);

/** 走到「投票」阶段，投完票，再走到下一题；返回新的 now */
function playRound(
  game: MostLikelyGame,
  now: number,
  votes: { voter: string; target: string | null }[],
): number {
  now += MOST_LIKELY_QUESTION_MS;
  expect(game.tick(now)).toBe(true);
  expect(game.phase).toBe("vote");
  for (const vote of votes) {
    expect(game.action(vote.voter, { type: "vote", targetId: vote.target }, now)).toBe(true);
  }
  expect(game.phase).toBe("reveal");
  now += MOST_LIKELY_REVEAL_MS;
  game.tick(now);
  return now;
}

describe("谁最可能", () => {
  it("开局进入读题阶段，题号从 1 开始", () => {
    const game = new MostLikelyGame(players, 0);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("question");
    expect(view.roundIndex).toBe(1);
    expect(view.totalRounds).toBe(8);
    expect(view.question.length).toBeGreaterThan(0);
    expect(view.players).toHaveLength(4);
    expect(view.scores.every((row) => row.score === 0)).toBe(true);
  });

  it("不能投自己，不能重复投，匿名阶段不下发票型", () => {
    const game = new MostLikelyGame(players, 0);
    game.tick(MOST_LIKELY_QUESTION_MS);
    expect(game.action("p1", { type: "vote", targetId: "p1" }, 10)).toBe(false);
    expect(game.action("p1", { type: "vote", targetId: "p2" }, 10)).toBe(true);
    expect(game.action("p1", { type: "vote", targetId: "p3" }, 10)).toBe(false);

    const view = game.viewFor("p2");
    expect(view.phase).toBe("vote");
    expect(view.votedIds).toEqual(["p1"]);
    expect(view.tally).toEqual([]);
  });

  it("全员投完提前揭晓，得票最多 +1，并列都加", () => {
    const game = new MostLikelyGame(players, 0);
    game.tick(MOST_LIKELY_QUESTION_MS);
    game.action("p1", { type: "vote", targetId: "p2" }, 10);
    game.action("p2", { type: "vote", targetId: "p2" }, 10); // 投自己，应被拒绝
    game.action("p2", { type: "vote", targetId: "p1" }, 10);
    game.action("p3", { type: "vote", targetId: "p2" }, 10);
    expect(game.phase).toBe("vote");
    game.action("p4", { type: "vote", targetId: "p2" }, 10);
    expect(game.phase).toBe("reveal");

    const view = game.viewFor("p1");
    const top = view.tally[0];
    expect(top?.playerId).toBe("p2");
    expect(top?.votes).toBe(3);
    expect(view.scores.find((row) => row.playerId === "p2")?.score).toBe(1);
  });

  it("超时没投的按弃权，没有人得分就进入下一题", () => {
    const game = new MostLikelyGame(players, 0);
    game.tick(MOST_LIKELY_QUESTION_MS);
    game.tick(MOST_LIKELY_QUESTION_MS + MOST_LIKELY_VOTE_MS);
    expect(game.phase).toBe("reveal");
    const view = game.viewFor("p1");
    expect(view.tally.every((row) => row.votes === 0)).toBe(true);
    expect(view.scores.every((row) => row.score === 0)).toBe(true);
  });

  it("8 题后没有并列就结束，只有一个赢家", () => {
    const game = new MostLikelyGame(players, 0);
    let now = 0;
    for (let round = 0; round < 8; round += 1) {
      now = playRound(game, now, [
        { voter: "p1", target: "p2" },
        { voter: "p2", target: "p1" },
        { voter: "p3", target: "p2" },
        { voter: "p4", target: "p2" },
      ]);
    }
    expect(game.phase).toBe("ended");
    expect(game.outcome?.winnerIds).toEqual(["p2"]);
    expect(game.viewFor("p1").scores[0]).toMatchObject({ playerId: "p2", score: 8 });
  });

  it("8 题后并列第一会加赛，最多加赛两题", () => {
    const game = new MostLikelyGame(players, 0);
    let now = 0;
    for (let round = 0; round < 4; round += 1) {
      now = playRound(game, now, [
        { voter: "p1", target: "p2" },
        { voter: "p2", target: "p1" },
        { voter: "p3", target: "p2" },
        { voter: "p4", target: "p2" },
      ]);
    }
    for (let round = 0; round < 4; round += 1) {
      now = playRound(game, now, [
        { voter: "p1", target: "p3" },
        { voter: "p2", target: "p3" },
        { voter: "p3", target: "p1" },
        { voter: "p4", target: "p3" },
      ]);
    }
    const tied = game.viewFor("p1");
    expect(game.phase).toBe("question");
    expect(tied.totalRounds).toBe(9);
    expect(tied.roundIndex).toBe(9);
    expect(MOST_LIKELY_MAX_OVERTIME).toBe(2);
  });
});
