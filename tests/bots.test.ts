import { describe, expect, it } from "vitest";
import { decideLockpick } from "../server/bots/lockpick";
import { decideMostLikely } from "../server/bots/most-likely";
import { nextBotIdentity } from "../server/bots/names";
import { planSyncTap } from "../server/bots/sync-tap";
import { decideTwoTruths } from "../server/bots/two-truths";
import { decideUno } from "../server/bots/uno";
import { RoomManager } from "../server/rooms";
import { supportsBots } from "../shared/games";
import type {
  LockpickView,
  MostLikelyView,
  PartyPlayerView,
  SyncTapView,
  TwoTruthsView,
  UnoCard,
  UnoPlayerView,
  UnoView,
} from "../shared/protocol";

const avatar = { text: "A", color: "#38bdf8" };

function unoPlayer(id: string, handCount = 5): UnoPlayerView {
  return { id, name: id, avatar, handCount, connected: true };
}

function unoCard(
  id: string,
  color: UnoCard["color"],
  kind: UnoCard["kind"],
  value?: number,
): UnoCard {
  return { id, color, kind, value };
}

function unoView(overrides: Partial<UnoView> = {}): UnoView {
  return {
    gameId: "uno",
    phase: "turn",
    players: [unoPlayer("b1"), unoPlayer("p1")],
    turnPlayerId: "b1",
    direction: 1,
    currentColor: "red",
    discardTop: unoCard("d1", "red", "number", 5),
    drawCount: 40,
    hand: [],
    playableIds: [],
    mustDraw: false,
    lastEvent: null,
    ...overrides,
  };
}

function partyPlayer(id: string, isBot = false): PartyPlayerView {
  return { id, name: id, avatar, connected: true, isBot };
}

function mostLikelyView(overrides: Partial<MostLikelyView> = {}): MostLikelyView {
  return {
    gameId: "most-likely",
    phase: "vote",
    roundIndex: 1,
    totalRounds: 8,
    question: "谁最可能忘记带钥匙？",
    deadline: Date.now() + 10_000,
    players: [partyPlayer("b1", true), partyPlayer("p1"), partyPlayer("p2")],
    votedIds: [],
    tally: [],
    scores: [],
    ...overrides,
  };
}

function twoTruthsView(overrides: Partial<TwoTruthsView> = {}): TwoTruthsView {
  return {
    gameId: "two-truths",
    phase: "write",
    roundIndex: 1,
    subjectId: null,
    lines: null,
    deadline: Date.now() + 10_000,
    players: [partyPlayer("b1", true), partyPlayer("p1"), partyPlayer("p2")],
    submittedIds: [],
    votedIds: [],
    reveal: null,
    scores: [],
    ...overrides,
  };
}

function syncTapView(overrides: Partial<SyncTapView> = {}): SyncTapView {
  return {
    gameId: "sync-tap",
    phase: "window",
    level: 1,
    totalLevels: 12,
    thresholdMs: 300,
    deadline: Date.now() + 2_000,
    taps: [
      { id: "b1", name: "b1", avatar, ms: null },
      { id: "p1", name: "p1", avatar, ms: null },
    ],
    deltaMs: null,
    livesLeft: 3,
    lastError: null,
    ...overrides,
  };
}

function lockpickView(overrides: Partial<LockpickView> = {}): LockpickView {
  return {
    gameId: "lockpick",
    phase: "playing",
    stageIndex: 1,
    totalStages: 5,
    deadline: Date.now() + 600_000,
    players: [partyPlayer("b1", true), partyPlayer("p1")],
    clues: ["第 1 位是 3", "第 2 位大于 4"],
    attemptsLeft: 3,
    lastGuess: null,
    lastGuessOk: null,
    solvedCount: 0,
    ...overrides,
  };
}

describe("电脑支持目录", () => {
  it("只对这 5 款游戏开放电脑", () => {
    for (const gameId of ["uno", "most-likely", "two-truths", "sync-tap", "lockpick"]) {
      expect(supportsBots(gameId), gameId).toBe(true);
    }
    for (const gameId of ["yiyu", "color", "draw", "undercover", "relay", "defuse", "werewolf"]) {
      expect(supportsBots(gameId), gameId).toBe(false);
    }
  });
});

describe("电脑名字", () => {
  it("带电脑前缀、机器人头像，且避开已有名字", () => {
    const first = nextBotIdentity([]);
    expect(first.name.startsWith("电脑·")).toBe(true);
    expect(first.avatar.text).toBe("🤖");

    const second = nextBotIdentity([first.name]);
    expect(second.name).not.toBe(first.name);
    expect(second.name.startsWith("电脑·")).toBe(true);
  });
});

describe("UNO 电脑", () => {
  it("优先出与当前颜色相同的数字牌", () => {
    const hand = [unoCard("r3", "red", "number", 3), unoCard("b5", "blue", "number", 5)];
    const action = decideUno(
      unoView({ hand, playableIds: ["r3", "b5"], players: [unoPlayer("b1"), unoPlayer("p1", 5)] }),
      "b1",
    );

    expect(action).toEqual({ type: "play", cardId: "r3" });
  });

  it("下家快赢时优先出功能牌", () => {
    const hand = [unoCard("r3", "red", "number", 3), unoCard("b6", "blue", "skip")];
    const action = decideUno(
      unoView({ hand, playableIds: ["r3", "b6"], players: [unoPlayer("b1"), unoPlayer("p1", 1)] }),
      "b1",
    );

    expect(action).toEqual({ type: "play", cardId: "b6" });
  });

  it("出万能牌时声明手牌里最多的颜色", () => {
    const hand = [
      unoCard("w1", "wild", "wild"),
      unoCard("r1", "red", "number", 1),
      unoCard("r2", "red", "number", 2),
      unoCard("b1", "blue", "number", 1),
    ];
    const action = decideUno(unoView({ hand, playableIds: ["w1"], currentColor: "green" }), "b1");

    expect(action).toEqual({ type: "play", cardId: "w1", color: "red" });
  });

  it("摸到可出的牌就出，摸到不能出的牌就过", () => {
    const drawn = unoCard("drawn", "blue", "number", 7);
    const play = decideUno(
      unoView({ hand: [drawn], playableIds: ["drawn"], mustDraw: true }),
      "b1",
    );
    expect(play).toEqual({ type: "play", cardId: "drawn" });

    const pass = decideUno(unoView({ hand: [drawn], playableIds: [], mustDraw: true }), "b1");
    expect(pass).toEqual({ type: "pass" });
  });

  it("没有可出的牌时摸牌；不是自己的回合不动作", () => {
    expect(decideUno(unoView({ hand: [unoCard("b5", "blue", "number", 5)] }), "b1")).toEqual({
      type: "draw",
    });
    expect(decideUno(unoView({ turnPlayerId: "p1" }), "b1")).toBeNull();
    expect(decideUno(unoView({ phase: "ended" }), "b1")).toBeNull();
  });
});

describe("谁最可能电脑", () => {
  it("投给一名其他在线玩家", () => {
    const action = decideMostLikely(mostLikelyView(), "b1");
    expect(action?.type).toBe("vote");
    expect(action?.targetId).not.toBe("b1");
    expect(["p1", "p2"]).toContain(action?.targetId);
  });

  it("已经投过、或不在投票阶段时不动作", () => {
    expect(decideMostLikely(mostLikelyView({ votedIds: ["b1"] }), "b1")).toBeNull();
    expect(decideMostLikely(mostLikelyView({ phase: "question" }), "b1")).toBeNull();
  });

  it("没有其他玩家时投弃权票", () => {
    const action = decideMostLikely(mostLikelyView({ players: [partyPlayer("b1", true)] }), "b1");
    expect(action).toEqual({ type: "vote", targetId: null });
  });
});

describe("两真一假电脑", () => {
  it("写三句互不相同的短句", () => {
    const action = decideTwoTruths(twoTruthsView(), "b1");
    expect(action?.type).toBe("write");
    if (action?.type !== "write") return;
    expect(action.lines).toHaveLength(3);
    expect(new Set(action.lines).size).toBe(3);
    for (const line of action.lines) {
      expect(line.length).toBeGreaterThanOrEqual(5);
      expect(line.length).toBeLessThanOrEqual(40);
    }
  });

  it("已经写过、或主角是自己时不动作", () => {
    expect(decideTwoTruths(twoTruthsView({ submittedIds: ["b1"] }), "b1")).toBeNull();
    expect(decideTwoTruths(twoTruthsView({ phase: "vote", subjectId: "b1" }), "b1")).toBeNull();
  });

  it("投票阶段选 0–2 中的一个下标", () => {
    const action = decideTwoTruths(twoTruthsView({ phase: "vote", subjectId: "p1" }), "b1");
    expect(action?.type).toBe("vote");
    if (action?.type === "vote") {
      expect(action.index).toBeGreaterThanOrEqual(0);
      expect(action.index).toBeLessThanOrEqual(2);
    }
  });
});

describe("同一秒电脑", () => {
  it("绝不在准备阶段抢跑", () => {
    const action = planSyncTap(
      syncTapView({ phase: "countdown" }),
      "b1",
      Date.now(),
      new Set(["p1"]),
    );
    expect(action).toBeNull();
  });

  it("真人按下后 10–35ms 内跟随", () => {
    const view = syncTapView({
      taps: [
        { id: "b1", name: "b1", avatar, ms: null },
        { id: "p1", name: "p1", avatar, ms: 0 },
      ],
    });
    const plan = planSyncTap(view, "b1", Date.now(), new Set(["p1"]));
    expect(plan?.action).toEqual({ type: "tap" });
    expect(plan?.delayMs).toBeGreaterThanOrEqual(10);
    expect(plan?.delayMs).toBeLessThanOrEqual(35);
  });

  it("没有真人按、窗口快结束时自行按下", () => {
    const plan = planSyncTap(
      syncTapView({ deadline: Date.now() + 500 }),
      "b1",
      Date.now(),
      new Set(["p1"]),
    );
    expect(plan?.action).toEqual({ type: "tap" });
  });

  it("已经按过就不再按", () => {
    const view = syncTapView({
      taps: [{ id: "b1", name: "b1", avatar, ms: 12 }],
    });
    expect(planSyncTap(view, "b1", Date.now(), new Set(["p1"]))).toBeNull();
  });

  it("全电脑时先由一台带头，其余跟随", () => {
    const lead = planSyncTap(
      syncTapView({ deadline: Date.now() + 1_700 }),
      "b1",
      Date.now(),
      new Set(),
    );
    expect(lead?.action).toEqual({ type: "tap" });

    const follow = planSyncTap(
      syncTapView({
        taps: [
          { id: "b2", name: "b2", avatar, ms: 0 },
          { id: "b1", name: "b1", avatar, ms: null },
        ],
      }),
      "b1",
      Date.now(),
      new Set(),
    );
    expect(follow?.action).toEqual({ type: "tap" });
  });
});

describe("协作开锁电脑", () => {
  it("每关把两条线索发到公屏，同一关不重复", () => {
    const first = decideLockpick(lockpickView(), null);
    expect(first?.chat).toContain("第 1 位是 3");
    expect(first?.chat).toContain("第 2 位大于 4");

    expect(decideLockpick(lockpickView(), 1)).toBeNull();
    expect(decideLockpick(lockpickView({ stageIndex: 2 }), 1)?.chat).toContain("第 1 位是 3");
  });

  it("结束或没有线索时不说话", () => {
    expect(decideLockpick(lockpickView({ phase: "ended" }), null)).toBeNull();
    expect(decideLockpick(lockpickView({ clues: [] }), null)).toBeNull();
  });
});

describe("房间里的电脑", () => {
  it("电脑自动准备、占座，不写入 token", () => {
    const manager = new RoomManager();
    const { record } = manager.create("房主", "screen");
    const bot = manager.addBot(record.room.code, "电脑·小蓝", { text: "🤖", color: "#38bdf8" });

    expect(bot).not.toBeNull();
    expect(bot?.isBot).toBe(true);
    expect(bot?.ready).toBe(true);
    expect(bot?.connected).toBe(true);
    expect(record.tokens.has(bot?.id ?? "")).toBe(false);
    expect(record.room.players.filter((player) => player.isBot)).toHaveLength(1);
  });

  it("房主离开时不会把电脑提升成房主", () => {
    const manager = new RoomManager();
    const { record } = manager.create("房主", "screen");
    const human = manager.join(record.room.code, "Bob", "player", undefined, { ready: true });
    expect(human.ok).toBe(true);
    if (!human.ok) return;

    manager.addBot(record.room.code, "电脑·小蓝", { text: "🤖", color: "#38bdf8" });
    const hostId = record.room.hostId;
    manager.removePlayer(record.room.code, hostId);

    expect(manager.get(record.room.code)?.room.hostId).toBe(human.player.id);
  });

  it("只剩电脑时按空房清理", () => {
    const manager = new RoomManager();
    const { record } = manager.create("房主", "screen");
    manager.addBot(record.room.code, "电脑·小蓝", { text: "🤖", color: "#38bdf8" });
    manager.removePlayer(record.room.code, record.room.hostId);

    expect(manager.get(record.room.code)).toBeUndefined();
  });
});
