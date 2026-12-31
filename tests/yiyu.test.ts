import { afterEach, describe, expect, it, vi } from "vitest";
import { YiyuGame } from "../server/games/yiyu";
import { defaultAvatar } from "../shared/avatars";
import type { Player } from "../shared/protocol";

const HOST_ID = "p1";

function makePlayers(count: number): Player[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    role: index === 0 ? "screen" : "player",
    seat: index,
    ready: true,
    connected: true,
    joinedAt: 0,
  }));
}

const players = makePlayers(4);
const participants = players.filter((player) => player.id !== HOST_ID);

function options(targetScore: number, roundSeconds: number) {
  return {
    targetScore,
    roundSeconds,
    hostId: HOST_ID,
    screenIds: [HOST_ID],
  };
}

function describerOf(game: YiyuGame): string | null {
  return game.viewFor(HOST_ID).turn?.describerId ?? null;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("一愚惊人", () => {
  it("开局只有大屏能看到词", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.01);
    const game = new YiyuGame(participants, options(3, 10), 1000);
    expect(game.phase).toBe("turn");
    expect(game.round).toBe(1);
    expect(typeof game.viewFor(HOST_ID).turn?.word).toBe("string");
    const describerId = game.viewFor(HOST_ID).turn?.describerId;
    for (const player of participants) {
      if (player.id === describerId) {
        expect(typeof game.viewFor(player.id).turn?.word).toBe("string");
      } else {
        expect(game.viewFor(player.id).turn?.word).toBeUndefined();
      }
    }
  });

  it("只有描述者和大屏能计分", () => {
    const game = new YiyuGame(participants, options(3, 10), 1000);
    const describer = describerOf(game);
    expect(describer).not.toBeNull();

    const other = players.find((player) => player.id !== describer && player.id !== HOST_ID);
    expect(other).toBeDefined();
    expect(game.action(other!.id, { type: "correct" }, 1200)).toBe(false);
    expect(game.action(describer!, { type: "correct" }, 1500)).toBe(true);
    expect(game.phase).toBe("reveal");
    expect(game.viewFor(HOST_ID).teams.some((team) => team.score === 1)).toBe(true);

    expect(game.tick(1500 + 1900)).toBe(true);
    expect(game.round).toBe(2);
    expect(game.action(HOST_ID, { type: "correct" }, 4000)).toBe(true);
    const total = game.viewFor(HOST_ID).teams.reduce((sum, team) => sum + team.score, 0);
    expect(total).toBe(2);
  });

  it("超时后进入揭晓且不加分", () => {
    const game = new YiyuGame(participants, options(3, 5), 0);
    expect(game.tick(4999)).toBe(false);
    expect(game.tick(5000)).toBe(true);
    expect(game.phase).toBe("reveal");
    expect(game.viewFor(HOST_ID).turn?.result).toBe("timeout");
    expect(game.viewFor(HOST_ID).teams.every((team) => team.score === 0)).toBe(true);
  });

  it("达到目标分后结束并产生胜者", () => {
    const game = new YiyuGame(participants, options(2, 100), 0);
    let clock = 0;
    for (let round = 0; round < 20 && game.phase !== "ended"; round++) {
      clock += 100;
      game.action(HOST_ID, { type: "correct" }, clock);
      clock += 2000;
      game.tick(clock);
    }
    expect(game.phase).toBe("ended");
    const view = game.viewFor(HOST_ID);
    expect(["A", "B"]).toContain(view.winnerTeam);
    expect(view.teams.some((team) => team.score >= 2)).toBe(true);
  });

  it("抢答只有参赛且非描述者的玩家能提交", () => {
    let game: YiyuGame | null = null;
    for (let attempt = 0; attempt < 300 && !game; attempt++) {
      const candidate = new YiyuGame(participants, options(9, 30), 0);
      if (candidate.viewFor(HOST_ID).turn?.mode === "rush") game = candidate;
    }
    expect(game).not.toBeNull();
    if (!game) return;

    const describer = describerOf(game);
    const guesser = players.find((player) => player.id !== describer && player.id !== HOST_ID);
    const word = game.viewFor(HOST_ID).turn?.word ?? "";

    expect(game.action(HOST_ID, { type: "guess", text: word }, 100)).toBe(false);
    expect(game.action(describer!, { type: "guess", text: word }, 100)).toBe(false);
    expect(game.action(guesser!.id, { type: "guess", text: "明显不对" }, 200)).toBe(true);
    expect(game.viewFor(HOST_ID).turn?.guesses.some((item) => !item.ok)).toBe(true);
    expect(game.viewFor(HOST_ID).teams.every((team) => team.score === 0)).toBe(true);

    expect(game.action(guesser!.id, { type: "guess", text: word }, 300)).toBe(true);
    expect(game.phase).not.toBe("turn");
    expect(game.viewFor(HOST_ID).teams.some((team) => team.score === 1)).toBe(true);
  });

  it("房主参赛时进入队伍；描述者手机和大屏能看到词，参赛房主不能代计分", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.01);
    const two = makePlayers(2);
    two[0]!.role = "player";
    // 让 p2 坐 0 号位先进 A 队，房主 p1 坐 1 号位进 B 队；第一回合 A 队 p2 描述
    two[0]!.seat = 1;
    two[1]!.seat = 0;
    const screenId = "screen-1";
    const game = new YiyuGame(
      two,
      { targetScore: 9, roundSeconds: 30, hostId: HOST_ID, hostPlays: true, screenIds: [screenId] },
      0,
    );

    const screenView = game.viewFor(screenId);
    const turn = screenView.turn!;
    expect(typeof turn.word).toBe("string");
    expect(
      screenView.teams.some((team) => team.members.some((member) => member.id === HOST_ID)),
    ).toBe(true);
    expect(game.viewFor(turn.describerId).turn?.word).toBe(turn.word);

    // 第一个回合是橙队的 p2 描述，房主 p1 不是描述者
    expect(turn.describerId).toBe("p2");
    expect(game.viewFor(HOST_ID).turn?.word).toBeUndefined();
    expect(game.action(HOST_ID, { type: "correct" }, 100)).toBe(false);
    expect(game.action(screenId, { type: "correct" }, 100)).toBe(false);
    expect(game.action(turn.describerId, { type: "correct" }, 120)).toBe(true);
  });

  it("掉线状态会同步到视图，且大屏不参赛", () => {
    const game = new YiyuGame(participants, options(9, 60), 0);
    const describer = describerOf(game)!;
    game.setConnected(describer, false);
    const view = game.viewFor(HOST_ID);
    expect(
      view.teams.some((team) =>
        team.members.some((member) => member.id === describer && !member.connected),
      ),
    ).toBe(true);
    expect(view.teams.every((team) => team.members.every((member) => member.id !== HOST_ID))).toBe(
      true,
    );
  });

  it("你画我猜模式：回合中只有描述者能看到词，大屏也看不到", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const game = new YiyuGame(participants, options(9, 30), 1000);
    const hostView = game.viewFor(HOST_ID);
    const turn = hostView.turn!;
    expect(turn.mode).toBe("draw");
    expect(turn.word).toBeUndefined();
    expect(turn.strokes).toEqual([]);

    const describerId = turn.describerId;
    expect(typeof game.viewFor(describerId).turn?.word).toBe("string");
    for (const player of participants) {
      if (player.id !== describerId) {
        expect(game.viewFor(player.id).turn?.word).toBeUndefined();
      }
    }
  });

  it("你画我猜模式：只有描述者能画笔迹或清空，并校验坐标、颜色、线宽与点数上限", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const game = new YiyuGame(participants, options(9, 30), 1000);
    const describerId = game.viewFor(HOST_ID).turn!.describerId;
    const other = participants.find((player) => player.id !== describerId)!;

    const base = {
      type: "stroke" as const,
      strokeId: "s-1",
      points: [
        { x: 0.1, y: 0.2 },
        { x: 1.2, y: 0.5 },
      ],
      color: "#123456",
      width: 100,
      start: true,
    };
    expect(game.stroke(other.id, base)).toBeNull();
    expect(game.stroke(describerId, { ...base, color: "red" })).toBeNull();
    expect(game.stroke(describerId, { ...base, points: [{ x: -0.1, y: 2 }] })).toBeNull();
    expect(game.clear(other.id)).toBe(false);
    expect(game.viewFor(HOST_ID).turn?.strokes).toEqual([]);

    const delta = game.stroke(describerId, base);
    expect(delta).toEqual({
      strokeId: "s-1",
      points: [{ x: 0.1, y: 0.2 }],
      color: "#123456",
      width: 24,
      start: true,
    });
    expect(game.viewFor(HOST_ID).turn?.strokes?.[0]?.points).toEqual([{ x: 0.1, y: 0.2 }]);

    expect(
      game.stroke(describerId, {
        ...base,
        start: false,
        points: [{ x: 0.2, y: 0.2 }],
      }),
    ).not.toBeNull();
    expect(game.viewFor(HOST_ID).turn?.strokes?.[0]?.points).toHaveLength(2);
    expect(game.clear(describerId)).toBe(true);
    expect(game.viewFor(HOST_ID).turn?.strokes).toEqual([]);

    // 单回合总点数上限 6000；超出后忽略
    const many = Array.from({ length: 200 }, () => ({ x: 0.5, y: 0.5 }));
    for (let index = 0; index < 30; index++) {
      expect(
        game.stroke(describerId, {
          ...base,
          strokeId: `fill-${index}`,
          points: many,
        }),
      ).not.toBeNull();
    }
    expect(
      game.stroke(describerId, { ...base, strokeId: "over-limit", points: [{ x: 0.1, y: 0.1 }] }),
    ).toBeNull();
  });

  it("你画我猜模式：笔迹累计到全量视图，猜对后揭晓，下一回合清空", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.99);
    const game = new YiyuGame(participants, options(9, 30), 1000);
    const turn = game.viewFor(HOST_ID).turn!;
    const describerId = turn.describerId;
    const other = participants.find((player) => player.id !== describerId)!;
    const word = game.viewFor(describerId).turn?.word;
    const action = {
      type: "stroke" as const,
      strokeId: "s-1",
      points: [{ x: 0.2, y: 0.3 }],
      color: "#111827",
      width: 10,
      start: true,
    };

    expect(game.stroke(describerId, action)).not.toBeNull();
    expect(game.action(other.id, { type: "guess", text: word ?? "" }, 1100)).toBe(false);
    expect(game.action(describerId, { type: "correct" }, 1200)).toBe(true);
    const reveal = game.viewFor(other.id);
    expect(reveal.phase).toBe("reveal");
    expect(reveal.turn?.word).toBe(word);
    expect(reveal.turn?.strokes).toHaveLength(1);

    expect(game.tick(1200 + 1900)).toBe(true);
    const next = game.viewFor(HOST_ID);
    expect(next.round).toBe(2);
    expect(next.turn?.mode).not.toBe("draw");
    expect(next.turn?.strokes).toBeUndefined();
  });

  it("非绘画模式忽略笔迹和清空动作", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.01);
    const game = new YiyuGame(participants, options(9, 30), 1000);
    const describerId = game.viewFor(HOST_ID).turn!.describerId;
    expect(game.viewFor(HOST_ID).turn?.mode).not.toBe("draw");
    const action = {
      type: "stroke" as const,
      strokeId: "s-1",
      points: [{ x: 0.2, y: 0.3 }],
      color: "#111827",
      width: 10,
      start: true,
    };
    expect(game.stroke(describerId, action)).toBeNull();
    expect(game.clear(describerId)).toBe(false);
    expect(game.viewFor(HOST_ID).turn?.strokes).toBeUndefined();
  });
});
