import { describe, expect, it } from "vitest";
import { GAME_CATALOG, getGameMeta, isPlayableGame } from "../shared/games";

describe("游戏目录开放状态", () => {
  it("键盘天空标记为开发中，暂不可玩", () => {
    expect(getGameMeta("skies")?.available).toBe(false);
    expect(isPlayableGame("skies")).toBe(false);
  });

  it("其余 12 个游戏保持可玩，开发中游戏不出现在可选列表里", () => {
    const playable = GAME_CATALOG.filter((game) => game.available).map((game) => game.id);
    expect(playable).toHaveLength(12);
    expect(playable).not.toContain("skies");
    expect(GAME_CATALOG).toHaveLength(13);
  });
});
