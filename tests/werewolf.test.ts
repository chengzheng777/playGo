import { describe, expect, it } from "vitest";
import { WEREWOLF_CONFIGS, WerewolfGame, WW_DAWN_MS } from "../server/games/werewolf";
import { defaultAvatar } from "../shared/avatars";
import type { WerewolfRole } from "../shared/protocol";

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

interface SeatInfo {
  id: string;
  number: number;
  name: string;
  role: WerewolfRole;
  alive: boolean;
}

function seatsOf(game: WerewolfGame): SeatInfo[] {
  return (game as unknown as { seats: SeatInfo[] }).seats;
}

function wolvesOf(game: WerewolfGame): SeatInfo[] {
  return seatsOf(game).filter((seat) => seat.role === "wolf");
}

function roleOf(game: WerewolfGame, role: WerewolfRole): SeatInfo | undefined {
  return seatsOf(game).find((seat) => seat.role === role);
}

function nonWolf(game: WerewolfGame, exclude: string[] = []): SeatInfo | undefined {
  return seatsOf(game).find((seat) => seat.role !== "wolf" && !exclude.includes(seat.id));
}

/** 一直 tick 到指定阶段（每次推进一个阶段/一位发言者） */
function tickUntil(game: WerewolfGame, phase: string, now: number, limit = 60): number {
  let cursor = now;
  let guard = 0;
  while (game.phase !== phase && game.phase !== "ended" && guard < limit) {
    cursor += 31_000;
    game.tick(cursor);
    guard += 1;
  }
  return cursor;
}

/** 从夜开始，全员不行动，推进到天亮（无人死亡） */
function skipNight(game: WerewolfGame, now: number): number {
  return tickUntil(game, "dawn", now);
}

function voteAll(game: WerewolfGame, targetId: string | null, now: number): void {
  for (const seat of seatsOf(game).filter((item) => item.alive)) {
    const target = targetId !== null && seat.id === targetId ? null : targetId;
    game.action(seat.id, { type: "vote", targetId: target }, now);
  }
}

describe("经典狼人杀", () => {
  it("6–12 人按表分配角色，编号从 1 开始", () => {
    for (const count of [6, 7, 8, 9, 10, 11, 12]) {
      const game = new WerewolfGame(makePlayers(count), 0);
      const seats = seatsOf(game);
      expect(seats.map((seat) => seat.number)).toEqual(
        Array.from({ length: count }, (_, index) => index + 1),
      );
      const config = WEREWOLF_CONFIGS[count];
      expect(seats.filter((seat) => seat.role === "wolf")).toHaveLength(config.wolves);
      expect(seats.filter((seat) => seat.role === "villager")).toHaveLength(config.villagers);
      for (const role of config.gods) {
        expect(seats.filter((seat) => seat.role === role)).toHaveLength(1);
      }
    }
  });

  it("夜间顺序：守卫 → 狼人 → 女巫 → 预言家", () => {
    const game = new WerewolfGame(makePlayers(10), 0);
    const guard = roleOf(game, "guard")!;
    const wolves = wolvesOf(game);
    const witch = roleOf(game, "witch")!;
    const seer = roleOf(game, "seer")!;
    const target = nonWolf(game)!;

    expect(game.viewFor(guard.id).nightStep).toBe("guard");
    game.action(guard.id, { type: "guard", targetId: target.id }, 0);
    expect(game.viewFor(guard.id).nightStep).toBe("wolf");

    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: target.id }, 0);
    expect(game.viewFor(witch.id).nightStep).toBe("witch");
    expect(game.viewFor(witch.id).witch?.victimId).toBe(target.id);

    game.action(witch.id, { type: "witch", action: "none" }, 0);
    expect(game.viewFor(seer.id).nightStep).toBe("seer");
    game.action(seer.id, { type: "seer", targetId: wolves[0].id }, 0);
    expect(game.phase).toBe("dawn");
  });

  it("狼刀目标天亮出局，且不公开身份", () => {
    const game = new WerewolfGame(makePlayers(6), 0);
    const wolves = wolvesOf(game);
    const target = nonWolf(game)!;
    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: target.id }, 0);
    let now = tickUntil(game, "dawn", 0);
    const view = game.viewFor(target.id);
    expect(view.deaths.map((death) => death.playerId)).toEqual([target.id]);
    expect(view.players.find((player) => player.id === target.id)?.alive).toBe(false);
    expect(view.players.every((player) => player.role === undefined)).toBe(true);
    now += WW_DAWN_MS + 10;
    game.tick(now);
    expect(game.phase).not.toBe("dawn");
  });

  it("女巫救人后无人出局（平安夜）", () => {
    const game = new WerewolfGame(makePlayers(6), 0);
    const wolves = wolvesOf(game);
    const witch = roleOf(game, "witch")!;
    const target = nonWolf(game)!;
    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: target.id }, 0);
    expect(game.viewFor(witch.id).nightStep).toBe("witch");
    expect(game.action(witch.id, { type: "witch", action: "save" }, 0)).toBe(true);
    const now = tickUntil(game, "dawn", 0);
    expect(game.viewFor(witch.id).deaths).toEqual([]);
    expect(game.viewFor(witch.id).witch?.save).toBe(0);
    void now;
  });

  it("女巫毒人后目标当夜死亡", () => {
    const game = new WerewolfGame(makePlayers(6), 0);
    const wolves = wolvesOf(game);
    const witch = roleOf(game, "witch")!;
    const villagers = seatsOf(game).filter((seat) => seat.role === "villager");
    const victim = villagers[0];
    const poisoned = villagers[1];
    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: victim.id }, 0);
    game.action(witch.id, { type: "witch", action: "poison", targetId: poisoned.id }, 0);
    tickUntil(game, "dawn", 0);
    const ids = game
      .viewFor(witch.id)
      .deaths.map((death) => death.playerId)
      .sort();
    expect(ids).toEqual([victim.id, poisoned.id].sort());
    expect(game.viewFor(witch.id).witch?.poison).toBe(0);
  });

  it("同守同救仍然死亡", () => {
    const game = new WerewolfGame(makePlayers(10), 0);
    const guard = roleOf(game, "guard")!;
    const wolves = wolvesOf(game);
    const witch = roleOf(game, "witch")!;
    const target = nonWolf(game)!;

    game.action(guard.id, { type: "guard", targetId: target.id }, 0);
    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: target.id }, 0);
    game.action(witch.id, { type: "witch", action: "save" }, 0);
    tickUntil(game, "dawn", 0);
    expect(game.viewFor(guard.id).deaths.map((death) => death.playerId)).toEqual([target.id]);
  });

  it("女巫首夜可以自救，第二夜不行", () => {
    const game = new WerewolfGame(makePlayers(6), 0);
    const wolves = wolvesOf(game);
    const witch = roleOf(game, "witch")!;
    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: witch.id }, 0);
    expect(game.viewFor(witch.id).nightStep).toBe("witch");
    expect(game.action(witch.id, { type: "witch", action: "save" }, 0)).toBe(true);

    const second = new WerewolfGame(makePlayers(6), 0);
    const witch2 = roleOf(second, "witch")!;
    (second as unknown as { day: number }).day = 2;
    for (const wolf of wolvesOf(second)) {
      second.action(wolf.id, { type: "wolf-kill", targetId: witch2.id }, 0);
    }
    expect(second.action(witch2.id, { type: "witch", action: "save" }, 0)).toBe(false);
  });

  it("预言家结果只发给本人，狼人互认", () => {
    const game = new WerewolfGame(makePlayers(6), 0);
    const wolves = wolvesOf(game);
    const seer = roleOf(game, "seer")!;
    const villager = roleOf(game, "villager")!;

    for (const wolf of wolves)
      game.action(wolf.id, { type: "wolf-kill", targetId: villager.id }, 0);
    const witch = roleOf(game, "witch")!;
    game.action(witch.id, { type: "witch", action: "none" }, 0);
    game.action(seer.id, { type: "seer", targetId: wolves[0].id }, 0);

    const seerView = game.viewFor(seer.id);
    expect(seerView.seerResult?.isWolf).toBe(true);
    expect(game.viewFor(villager.id).seerResult).toBeUndefined();
    expect(game.viewFor(wolves[0].id).teammates).toHaveLength(wolves.length - 1);
    expect(game.viewFor(villager.id).teammates).toBeUndefined();
  });

  it("猎人被刀后可以开枪带走一名玩家", () => {
    const game = new WerewolfGame(makePlayers(7), 0);
    const wolves = wolvesOf(game);
    const hunter = roleOf(game, "hunter")!;
    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: hunter.id }, 0);
    tickUntil(game, "hunter", 0);
    expect(game.phase).toBe("hunter");
    expect(game.viewFor(hunter.id).speakerId).toBeUndefined();
    game.action(hunter.id, { type: "hunter", targetId: wolves[0].id }, 0);
    const view = game.viewFor(hunter.id);
    expect(view.deaths.map((death) => death.playerId)).toContain(wolves[0].id);
    expect(view.players.find((player) => player.id === wolves[0].id)?.alive).toBe(false);
  });

  it("被毒死的猎人不能开枪", () => {
    const game = new WerewolfGame(makePlayers(7), 0);
    const wolves = wolvesOf(game);
    const hunter = roleOf(game, "hunter")!;
    const witch = roleOf(game, "witch")!;
    const villager = roleOf(game, "villager")!;

    for (const wolf of wolves)
      game.action(wolf.id, { type: "wolf-kill", targetId: villager.id }, 0);
    game.action(witch.id, { type: "witch", action: "poison", targetId: hunter.id }, 0);
    tickUntil(game, "dawn", 0);
    tickUntil(game, "speech", 0);
    expect(game.phase).not.toBe("hunter");
  });

  it("屠边：杀光神职后狼人获胜", () => {
    const game = new WerewolfGame(makePlayers(6), 0);
    const wolves = wolvesOf(game);
    const seer = roleOf(game, "seer")!;
    const witch = roleOf(game, "witch")!;

    // 第一夜杀预言家
    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: seer.id }, 0);
    let now = tickUntil(game, "dawn", 0);
    now = tickUntil(game, "vote", now);
    voteAll(game, null, now);
    now = tickUntil(game, "night", now);

    // 第二夜杀女巫
    for (const wolf of wolves) game.action(wolf.id, { type: "wolf-kill", targetId: witch.id }, 0);
    now = tickUntil(game, "ended", now);
    const view = game.viewFor(wolves[0].id);
    expect(view.outcome?.winnerIds.sort()).toEqual(wolves.map((wolf) => wolf.id).sort());
  });

  it("放逐全部狼人后好人获胜", () => {
    const game = new WerewolfGame(makePlayers(6), 0);
    const wolves = wolvesOf(game);
    let now = skipNight(game, 0);
    now = tickUntil(game, "vote", now);

    voteAll(game, wolves[0].id, now);
    now = tickUntil(game, "night", now);
    now = skipNight(game, now);
    now = tickUntil(game, "vote", now);

    voteAll(game, wolves[1].id, now);
    const view = game.viewFor(wolves[0].id);
    expect(game.phase).toBe("ended");
    expect(view.outcome?.winnerIds).toHaveLength(4);
    expect(view.reveal).toHaveLength(6);
  });
});
