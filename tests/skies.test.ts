import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  replay,
  SKIES_COUNTDOWN_MS,
  SKIES_DROP_GRACE_MS,
  SKIES_RACE_MS,
  SKIES_RESULT_MS,
  SkiesGame,
} from "../server/games/skies";
import { defaultAvatar } from "../shared/avatars";
import { decodeTick, encodeTick, fromBase64, toBase64 } from "../shared/skies/log";

const fixture = readFileSync(
  new URL("./fixtures/skies-stage0.txt", import.meta.url),
  "utf8",
).trim();

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

describe("skies · 输入日志编解码", () => {
  it("一个字节能还原方向、跳跃与减速", () => {
    const input = { up: 1, down: 0, left: 0, right: 1, slow: true };
    const byte = encodeTick(input, true);
    const back = decodeTick(byte);
    expect(back.jump).toBe(true);
    expect(back.input).toEqual({ up: 1, down: 0, left: 0, right: 1, slow: true });
  });

  it("base64 往返一致，非法输入返回 null", () => {
    const bytes = Uint8Array.from([0, 1, 16, 255, 32]);
    expect(Array.from(fromBase64(toBase64(bytes)) ?? [])).toEqual(Array.from(bytes));
    expect(fromBase64("不是 base64")).toBeNull();
    expect(fromBase64("abc")).toBeNull();
  });
});

describe("skies · 服务端重放", () => {
  it("重放 fixture 能算出约 7 秒的完赛成绩，且可重复", () => {
    const first = replay(fixture, 0);
    const second = replay(fixture, 0);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(first).toBeGreaterThan(6);
    expect(first).toBeLessThan(8);
  });

  it("日志被截断到一半就不可信", () => {
    expect(replay(fixture.slice(0, Math.floor(fixture.length / 2)), 0)).toBeNull();
  });

  it("空日志、乱码、过短都不通过", () => {
    expect(replay("", 0)).toBeNull();
    expect(replay("!!!!", 0)).toBeNull();
    expect(replay(toBase64(Uint8Array.from([1, 1, 1])), 0)).toBeNull();
  });
});

describe("skies · 竞速与淘汰", () => {
  it("单轮时长给足（≥ 60 秒），死亡不至于直接超时", () => {
    expect(SKIES_RACE_MS).toBeGreaterThanOrEqual(60_000);
  });

  it("两人同关冲线：按用时排名，末位淘汰，只剩一人时结束", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(2), now);
    expect(game.phase).toBe("countdown");

    game.tick(now + SKIES_COUNTDOWN_MS);
    expect(game.phase).toBe("race");

    const time = replay(fixture, 0) ?? 0;
    expect(
      game.action("p1", { type: "skies.finish", round: 1, time, log: fixture }, now + 1_000),
    ).toBe(true);
    expect(
      game.action("p2", { type: "skies.finish", round: 1, time, log: fixture }, now + 1_100),
    ).toBe(true);

    const view = game.viewFor("p1");
    expect(view.phase).toBe("result");
    expect(view.players.find((player) => player.id === "p1")?.place).toBe(1);
    expect(view.players.find((player) => player.id === "p2")?.place).toBe(2);
    expect(view.players.find((player) => player.id === "p2")?.eliminated).toBe(true);
    expect(view.players.find((player) => player.id === "p1")?.score).toBe(2);

    game.tick(now + 1_100 + SKIES_RESULT_MS);
    expect(game.phase).toBe("ended");
    expect(game.outcome?.winnerIds).toEqual(["p1"]);
  });

  it("日志不可信的一方记 invalid 并排在最后", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(3), now);
    game.tick(now + SKIES_COUNTDOWN_MS);
    const time = replay(fixture, 0) ?? 0;
    game.action("p1", { type: "skies.finish", round: 1, time, log: fixture }, now + 900);
    game.action("p2", { type: "skies.finish", round: 1, time, log: fixture }, now + 1_000);
    game.action("p3", { type: "skies.finish", round: 1, time: 0.1, log: fixture }, now + 1_100);

    const view = game.viewFor("p3");
    const p3 = view.players.find((player) => player.id === "p3");
    expect(p3?.invalid).toBe(true);
    expect(p3?.place).toBe(3);
    expect(p3?.eliminated).toBe(true);
    expect(view.players.find((player) => player.id === "p1")?.score).toBe(3);
    expect(view.players.find((player) => player.id === "p2")?.score).toBe(2);
  });

  it("45 秒没人完赛：按进度排名，但全员无效时本轮不淘汰", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(2), now);
    game.tick(now + SKIES_COUNTDOWN_MS);
    game.progress("p1", { round: 1, seq: 1, s: 20, x: 0, y: 0, finished: false });
    game.progress("p2", { round: 1, seq: 1, s: 8, x: 0.5, y: 0, finished: false });

    game.tick(now + SKIES_COUNTDOWN_MS + SKIES_RACE_MS);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("result");
    expect(view.players.find((player) => player.id === "p1")?.place).toBe(1);
    expect(view.players.find((player) => player.id === "p2")?.place).toBe(2);
    expect(view.players.some((player) => player.eliminated)).toBe(false);

    game.tick(now + SKIES_COUNTDOWN_MS + SKIES_RACE_MS + SKIES_RESULT_MS);
    expect(game.viewFor("p1").round).toBe(2);
    expect(game.viewFor("p1").phase).toBe("countdown");
  });

  it("掉线先给宽限：8 秒内回来还能继续，超时才 DNF 淘汰", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(2), now);
    game.tick(now + SKIES_COUNTDOWN_MS);
    expect(game.setConnected("p2", false)).toBe(true);
    expect(game.viewFor("p1").players.find((player) => player.id === "p2")?.eliminated).toBe(false);

    game.tick(now + SKIES_COUNTDOWN_MS + 3_000);
    expect(game.viewFor("p1").players.find((player) => player.id === "p2")?.eliminated).toBe(false);

    game.setConnected("p2", true);
    game.tick(now + SKIES_COUNTDOWN_MS + SKIES_DROP_GRACE_MS + 1_000);
    expect(game.viewFor("p1").players.find((player) => player.id === "p2")?.eliminated).toBe(false);
    expect(game.phase).toBe("race");
  });

  it("掉线超过宽限：本轮 DNF 并淘汰，只剩一人就结束", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(2), now);
    game.tick(now + SKIES_COUNTDOWN_MS);
    game.setConnected("p2", false);
    game.tick(now + SKIES_COUNTDOWN_MS + SKIES_DROP_GRACE_MS + 100);
    expect(game.viewFor("p1").players.find((player) => player.id === "p2")?.eliminated).toBe(true);
    expect(game.phase).toBe("result");
    game.tick(now + SKIES_COUNTDOWN_MS + SKIES_DROP_GRACE_MS + 100 + SKIES_RESULT_MS);
    expect(game.phase).toBe("ended");
    expect(game.outcome?.winnerIds).toEqual(["p1"]);
  });

  it("进度上报只用于展示，clamp 到 0..1", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(2), now);
    game.tick(now + SKIES_COUNTDOWN_MS);
    game.progress("p1", { round: 1, seq: 1, s: 999, x: 0, y: 0, finished: false });
    expect(game.viewFor("p1").players[0]?.progress).toBe(1);
    game.progress("p1", { round: 2, seq: 2, s: 10, x: 0, y: 0, finished: false });
    expect(game.viewFor("p1").players[0]?.progress).toBe(1);
  });

  it("打满 3 轮：按名次分累计，轮末不淘汰（全员无效）", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(3), now);
    let clock = now;

    for (let round = 1; round <= 3; round += 1) {
      clock += SKIES_COUNTDOWN_MS;
      game.tick(clock);
      expect(game.viewFor("p1").phase).toBe("race");
      game.progress("p1", { round, seq: 1, s: 30, x: 0, y: 0, finished: false });
      game.progress("p2", { round, seq: 1, s: 20, x: 0, y: 0, finished: false });
      game.progress("p3", { round, seq: 1, s: 10, x: 0, y: 0, finished: false });
      clock += SKIES_RACE_MS;
      game.tick(clock);
      expect(game.viewFor("p1").phase).toBe("result");
      if (round < 3) {
        clock += SKIES_RESULT_MS;
        game.tick(clock);
        expect(game.viewFor("p1").round).toBe(round + 1);
      }
    }

    clock += SKIES_RESULT_MS;
    game.tick(clock);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("ended");
    expect(view.players.find((player) => player.id === "p1")?.score).toBe(9);
    expect(view.players.find((player) => player.id === "p2")?.score).toBe(6);
    expect(view.players.find((player) => player.id === "p3")?.score).toBe(3);
    expect(game.outcome?.winnerIds).toEqual(["p1"]);
  });

  it("单人也能玩：不淘汰，跑满 3 轮，完成过就算赢", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(1), now);
    expect(game.viewFor("p1").players.length).toBe(1);

    game.tick(now + SKIES_COUNTDOWN_MS);
    expect(game.phase).toBe("race");
    const time = replay(fixture, 0) ?? 0;
    game.action("p1", { type: "skies.finish", round: 1, time, log: fixture }, now + 7_000);

    let clock = now + 7_000;
    expect(game.phase).toBe("result");
    expect(game.viewFor("p1").players[0]?.eliminated).toBe(false);

    for (let round = 2; round <= 3; round += 1) {
      clock += SKIES_RESULT_MS;
      game.tick(clock);
      expect(game.viewFor("p1").phase).toBe("countdown");
      expect(game.viewFor("p1").round).toBe(round);
      clock += SKIES_COUNTDOWN_MS;
      game.tick(clock);
      expect(game.viewFor("p1").phase).toBe("race");
      clock += SKIES_RACE_MS;
      game.tick(clock);
    }

    clock += SKIES_RESULT_MS;
    game.tick(clock);
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("win");
    expect(game.outcome?.winnerIds).toEqual(["p1"]);
  });

  it("单人一轮都没完成：判负", () => {
    const now = 1_000;
    const game = new SkiesGame(makePlayers(1), now);
    let clock = now;
    for (let round = 1; round <= 3; round += 1) {
      clock += SKIES_COUNTDOWN_MS;
      game.tick(clock);
      clock += SKIES_RACE_MS;
      game.tick(clock);
      clock += SKIES_RESULT_MS;
      game.tick(clock);
    }
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("lose");
  });
});
