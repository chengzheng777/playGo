import { describe, expect, it } from "vitest";
import {
  UNDERCOVER_DESCRIBE_MS,
  UNDERCOVER_TALLY_MS,
  UNDERCOVER_VOTE_MS,
  UNDERCOVER_WORD_MS,
  UndercoverGame,
} from "../server/games/undercover";
import { defaultAvatar } from "../shared/avatars";

interface SeatInfo {
  id: string;
  name: string;
  alive: boolean;
  role: "civilian" | "undercover";
  word: string;
}

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

/** 测试用：直接读引擎里的身份，避免依赖随机结果 */
function seatsOf(game: UndercoverGame): SeatInfo[] {
  return (game as unknown as { seats: SeatInfo[] }).seats;
}

/** 推过发词阶段 */
function toDescribe(game: UndercoverGame, now: number): number {
  now += UNDERCOVER_WORD_MS + 10;
  game.tick(now);
  return now;
}

/** 让所有发言人点「说完了」，进入投票 */
function toVote(game: UndercoverGame, now: number): number {
  now = toDescribe(game, now);
  let guard = 0;
  while (game.phase === "describe" && guard < 30) {
    const speakerId = game.viewFor("probe").speakerId;
    now += 10;
    game.action(speakerId ?? "p1", { type: "next" }, now);
    guard += 1;
  }
  expect(game.phase).toBe("vote");
  return now;
}

/** 所有人投给 targetId（targetId 自己投别人，避免投自己） */
function voteAll(game: UndercoverGame, targetId: string, now: number): number {
  const alive = seatsOf(game).filter((seat) => seat.alive);
  const fallback = alive.find((seat) => seat.id !== targetId)?.id ?? targetId;
  for (const seat of alive) {
    game.action(
      seat.id,
      { type: "vote", targetId: seat.id === targetId ? fallback : targetId },
      now,
    );
  }
  return now;
}

/** 全员弃权 */
function abstainAll(game: UndercoverGame, now: number): number {
  for (const seat of seatsOf(game).filter((item) => item.alive)) {
    game.action(seat.id, { type: "vote", targetId: null }, now);
  }
  return now;
}

describe("谁是卧底", () => {
  it("4–5 人 1 个卧底，卧底拿到的是另一个词", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    const seats = seatsOf(game);
    expect(seats).toHaveLength(4);
    expect(seats.filter((seat) => seat.role === "undercover")).toHaveLength(1);
    const words = new Set(seats.map((seat) => seat.word));
    expect(words.size).toBe(2);
  });

  it("6–8 人 2 个卧底", () => {
    const game = new UndercoverGame(makePlayers(7), 0);
    expect(seatsOf(game).filter((seat) => seat.role === "undercover")).toHaveLength(2);
  });

  it("发词阶段不告诉任何人身份，只给本人词", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("word");
    expect(view.myWord).toBeDefined();
    for (const player of view.players) {
      expect(player.role).toBeUndefined();
      expect(player.word).toBeUndefined();
    }
  });

  it("不能投自己、不能重复投、只能投活着的人", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    const now = toVote(game, 0);
    expect(game.action("p1", { type: "vote", targetId: "p1" }, now)).toBe(false);
    expect(game.action("p1", { type: "vote", targetId: "p2" }, now)).toBe(true);
    expect(game.action("p1", { type: "vote", targetId: "p3" }, now)).toBe(false);
    expect(game.action("p9", { type: "vote", targetId: "p2" }, now)).toBe(false);
  });

  it("最高票出局，并公开身份与词", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    let now = toVote(game, 0);
    const target = seatsOf(game)[1];
    now = voteAll(game, target.id, now);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("tally");
    expect(view.eliminated?.playerId).toBe(target.id);
    expect(view.eliminated?.role).toBe(target.role);
    expect(view.eliminated?.word).toBe(target.word);
    const victim = view.players.find((player) => player.id === target.id);
    expect(victim?.alive).toBe(false);
    expect(victim?.role).toBe(target.role);
  });

  it("平票进入加投，加投仍平票则本轮无人出局", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    let now = toVote(game, 0);
    const seats = seatsOf(game);
    // p1、p2 各得两票
    game.action("p1", { type: "vote", targetId: seats[1].id }, now);
    game.action("p2", { type: "vote", targetId: seats[0].id }, now);
    game.action("p3", { type: "vote", targetId: seats[0].id }, now);
    game.action("p4", { type: "vote", targetId: seats[1].id }, now);

    let view = game.viewFor("p1");
    expect(view.phase).toBe("runoff");
    expect(view.runoffIds).toHaveLength(2);

    now = abstainAll(game, now + 10);
    view = game.viewFor("p1");
    expect(view.phase).toBe("tally");
    expect(view.eliminated).toBeNull();
  });

  it("连续两轮无人出局判卧底胜", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    let now = 0;
    for (let round = 0; round < 2; round += 1) {
      now = toVote(game, now + UNDERCOVER_TALLY_MS * round);
      now = abstainAll(game, now);
      now = now + UNDERCOVER_TALLY_MS + 10;
      game.tick(now);
    }
    expect(game.phase).toBe("ended");
    const undercovers = seatsOf(game).filter((seat) => seat.role === "undercover");
    expect(game.outcome?.winnerIds).toEqual(undercovers.map((seat) => seat.id));
  });

  it("卧底全部出局，平民获胜", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    const undercover = seatsOf(game).find((seat) => seat.role === "undercover");
    let now = toVote(game, 0);
    now = voteAll(game, undercover?.id ?? "", now);
    now += UNDERCOVER_TALLY_MS + 10;
    game.tick(now);
    expect(game.phase).toBe("ended");
    const civilians = seatsOf(game).filter((seat) => seat.role === "civilian");
    expect(new Set(game.outcome?.winnerIds)).toEqual(new Set(civilians.map((seat) => seat.id)));
  });

  it("存活只剩两人且卧底还活着，卧底获胜", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    const seats = seatsOf(game);
    const undercover = seats.find((seat) => seat.role === "undercover");
    const civilians = seats.filter((seat) => seat.role === "civilian");

    let now = toVote(game, 0);
    now = voteAll(game, civilians[0].id, now);
    now += UNDERCOVER_TALLY_MS + 10;
    game.tick(now);
    expect(game.phase).toBe("describe");

    now = toVote(game, now + 10);
    now = voteAll(game, civilians[1].id, now);
    now += UNDERCOVER_TALLY_MS + 10;
    game.tick(now);

    expect(game.phase).toBe("ended");
    expect(game.outcome?.winnerIds).toEqual([undercover?.id]);
  });

  it("描述阶段超时自动换下一位，全部说完进入投票", () => {
    const game = new UndercoverGame(makePlayers(4), 0);
    let now = toDescribe(game, 0);
    expect(game.phase).toBe("describe");
    for (let index = 0; index < 4; index += 1) {
      now += UNDERCOVER_DESCRIBE_MS + 5;
      game.tick(now);
    }
    expect(game.phase).toBe("vote");
    expect(game.viewFor("p1").deadline).toBe(now + UNDERCOVER_VOTE_MS);
  });
});
