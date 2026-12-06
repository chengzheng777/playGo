import { describe, expect, it } from "vitest";
import {
  RELAY_DRAW_MS,
  RELAY_GUESS_MS,
  RELAY_REVEAL_CHAIN_MS,
  RELAY_WRITE_MS,
  RelayGame,
} from "../server/games/relay";
import { defaultAvatar } from "../shared/avatars";

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

function stroke(id: string, start = true) {
  return {
    type: "stroke" as const,
    strokeId: id,
    points: [
      { x: 0.1, y: 0.2 },
      { x: 0.2, y: 0.3 },
    ],
    color: "#1e293b",
    width: 8,
    start,
  };
}

/** 写词并推进到第 0 步 */
function startSteps(game: RelayGame, count: number): number {
  for (let index = 0; index < count; index += 1) {
    game.action(`p${index + 1}`, { type: "word", text: `词${index + 1}` }, 0);
  }
  expect(game.phase).toBe("step");
  return 0;
}

/** 当前步骤全员提交（画或猜） */
function submitAll(game: RelayGame, count: number, now: number): number {
  const phase = game.viewFor("p1");
  for (let index = 0; index < count; index += 1) {
    const id = `p${index + 1}`;
    if (phase.task === "draw") {
      game.action(id, stroke(`s${id}`), now);
      game.action(id, { type: "submit" }, now);
    } else {
      game.action(id, { type: "guess", text: `猜${index + 1}` }, now);
    }
  }
  return now + 5;
}

describe("传画接龙", () => {
  it("4 人开局：4 条链、4 步、先写词", () => {
    const game = new RelayGame(makePlayers(4), 0);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("write");
    expect(view.chainCount).toBe(4);
    expect(view.totalSteps).toBe(4);
    expect(view.task).toBeNull();
  });

  it("写词校验与超时补词", () => {
    const game = new RelayGame(makePlayers(4), 0);
    expect(game.action("p1", { type: "word", text: "" }, 0)).toBe(false);
    expect(game.action("p1", { type: "word", text: "火锅" }, 0)).toBe(true);
    expect(game.action("p1", { type: "word", text: "烧烤" }, 0)).toBe(false);
    game.tick(RELAY_WRITE_MS + 10);
    const view = game.viewFor("p2");
    expect(view.phase).toBe("step");
    expect(view.task).toBe("draw");
    expect(view.prompt?.kind).toBe("word");
    expect((view.prompt?.text ?? "").length).toBeGreaterThan(0);
  });

  it("第 0 步每人画自己的词，第 1 步换成别人的画", () => {
    const game = new RelayGame(makePlayers(4), 0);
    let now = startSteps(game, 4);
    for (let index = 0; index < 4; index += 1) {
      game.action(`p${index + 1}`, stroke(`s${index + 1}`), now);
      game.action(`p${index + 1}`, { type: "submit" }, now);
    }
    now += 10;

    const view = game.viewFor("p1");
    expect(view.phase).toBe("step");
    expect(view.task).toBe("guess");
    // p1 在第 1 步处理 p4 的链，提示就是 p4 画的那张
    expect(view.prompt?.kind).toBe("draw");
    expect(view.prompt?.strokes?.[0]?.id).toBe("s4");
  });

  it("只有当前环节的负责人能提交，画手不能提交猜词", () => {
    const game = new RelayGame(makePlayers(4), 0);
    const now = startSteps(game, 4);
    expect(game.action("p1", { type: "guess", text: "乱猜" }, now)).toBe(false);
    expect(game.action("p9", stroke("x"), now)).toBe(false);
  });

  it("全员提交自动进入下一步，超时按占位继续", () => {
    const game = new RelayGame(makePlayers(4), 0);
    const now = startSteps(game, 4);
    game.action("p1", stroke("a"), now);
    game.action("p1", { type: "submit" }, now);
    expect(game.viewFor("p1").submittedIds).toEqual(["p1"]);
    game.tick(now + RELAY_DRAW_MS + 10);
    expect(game.viewFor("p1").task).toBe("guess");
    game.tick(now + RELAY_DRAW_MS + RELAY_GUESS_MS + 20);
    expect(game.viewFor("p1").task).toBe("draw");
  });

  it("走完全部步数后逐条揭晓，再进入投票", () => {
    const game = new RelayGame(makePlayers(4), 0);
    let now = startSteps(game, 4);
    for (let step = 0; step < 4; step += 1) {
      now = submitAll(game, 4, now);
      if (step < 3) now += 10;
    }
    expect(game.phase).toBe("reveal");
    expect(game.viewFor("p1").reveal?.nodes).toHaveLength(5); // 词 + 4 手
    for (let index = 0; index < 4; index += 1) {
      now += RELAY_REVEAL_CHAIN_MS + 10;
      game.tick(now);
    }
    expect(game.phase).toBe("vote");
  });

  it("投票不能投自己的链，票最多的链主人获胜", () => {
    const game = new RelayGame(makePlayers(4), 0);
    let now = startSteps(game, 4);
    for (let step = 0; step < 4; step += 1) now = submitAll(game, 4, now);
    for (let index = 0; index < 4; index += 1) {
      now += RELAY_REVEAL_CHAIN_MS + 10;
      game.tick(now);
    }
    expect(game.phase).toBe("vote");

    expect(game.action("p1", { type: "vote", chainId: "c0" }, now)).toBe(false);
    game.action("p1", { type: "vote", chainId: "c1" }, now);
    game.action("p2", { type: "vote", chainId: "c0" }, now);
    game.action("p3", { type: "vote", chainId: "c1" }, now);
    game.action("p4", { type: "vote", chainId: "c1" }, now);
    expect(game.phase).toBe("ended");
    expect(game.outcome?.winnerIds).toEqual(["p2"]);
  });
});
