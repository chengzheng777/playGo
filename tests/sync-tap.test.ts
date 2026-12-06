import { describe, expect, it } from "vitest";
import {
  SYNC_TAP_COUNTDOWN_MS,
  SYNC_TAP_LIVES,
  SYNC_TAP_RESULT_MS,
  SYNC_TAP_THRESHOLDS,
  SyncTapGame,
} from "../server/games/sync-tap";
import { defaultAvatar } from "../shared/avatars";

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

const players = makePlayers(3);

/** 从 countdown 推到 open window，返回窗口打开的时刻 */
function openWindow(game: SyncTapGame, now: number): number {
  now += SYNC_TAP_COUNTDOWN_MS + 100;
  expect(game.tick(now)).toBe(true);
  expect(game.phase).toBe("ready");
  now += 5_000;
  expect(game.tick(now)).toBe(true);
  expect(game.phase).toBe("window");
  return now;
}

function tapAll(game: SyncTapGame, now: number, spacing: number): number {
  let cursor = now;
  for (const player of players) {
    game.action(player.id, { type: "tap" }, cursor);
    cursor += spacing;
  }
  return cursor;
}

describe("同一秒", () => {
  it("开局是倒计时，第 1 关阈值 300ms", () => {
    const game = new SyncTapGame(players, 0);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("countdown");
    expect(view.level).toBe(1);
    expect(view.thresholdMs).toBe(SYNC_TAP_THRESHOLDS[0]);
    expect(view.livesLeft).toBe(SYNC_TAP_LIVES);
  });

  it("窗口没开就按算抢跑，直接扣一条命并重试本关", () => {
    const game = new SyncTapGame(players, 0);
    expect(game.action("p1", { type: "tap" }, 100)).toBe(true);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("result");
    expect(view.lastError).toBe("early");
    expect(view.livesLeft).toBe(SYNC_TAP_LIVES - 1);
    expect(view.level).toBe(1);
  });

  it("全员在阈值内按下就过关，极差按服务端时间算", () => {
    const game = new SyncTapGame(players, 0);
    const open = openWindow(game, 0);
    // 3 个人间隔 20ms，极差 40ms
    tapAll(game, open, 20);
    const view = game.viewFor("p1");
    expect(view.phase).toBe("result");
    expect(view.deltaMs).toBe(40);
    expect(view.lastError).toBeNull();
    expect(view.livesLeft).toBe(SYNC_TAP_LIVES);

    game.tick(open + 40 + SYNC_TAP_RESULT_MS + 10);
    expect(game.viewFor("p1").level).toBe(2);
    expect(game.viewFor("p1").thresholdMs).toBe(SYNC_TAP_THRESHOLDS[1]);
  });

  it("差太多算失误，扣命并重试同一关", () => {
    const game = new SyncTapGame(players, 0);
    const open = openWindow(game, 0);
    tapAll(game, open, 500); // 极差 1000ms > 300
    const view = game.viewFor("p1");
    expect(view.lastError).toBe("spread");
    expect(view.livesLeft).toBe(SYNC_TAP_LIVES - 1);
    game.tick(open + 1_500 + SYNC_TAP_RESULT_MS + 10);
    expect(game.viewFor("p1").level).toBe(1);
  });

  it("少按算失误", () => {
    const game = new SyncTapGame(players, 0);
    const open = openWindow(game, 0);
    game.action("p1", { type: "tap" }, open);
    // 窗口到点自动结算
    game.tick(open + 9_000);
    const view = game.viewFor("p1");
    expect(view.lastError).toBe("missing");
    expect(view.livesLeft).toBe(SYNC_TAP_LIVES - 1);
  });

  it("通关 12 关全队胜利", () => {
    const game = new SyncTapGame(players, 0);
    let now = 0;
    for (let level = 0; level < SYNC_TAP_THRESHOLDS.length; level += 1) {
      now = openWindow(game, now);
      tapAll(game, now, 5);
      if (level < SYNC_TAP_THRESHOLDS.length - 1) {
        now += SYNC_TAP_RESULT_MS + 50;
        game.tick(now);
      }
    }
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("win");
    expect(game.outcome?.winnerIds).toHaveLength(3);
  });

  it("三次失误全队失败", () => {
    const game = new SyncTapGame(players, 0);
    let now = 0;
    for (let attempt = 0; attempt < SYNC_TAP_LIVES; attempt += 1) {
      now = openWindow(game, now);
      game.action("p1", { type: "tap" }, now + 900);
      const settleAt = now + 6_000;
      game.tick(settleAt);
      if (game.phase === "ended") break;
      expect(game.phase).toBe("result");
      now = settleAt + SYNC_TAP_RESULT_MS + 50;
      game.tick(now);
    }
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("lose");
  });
});
