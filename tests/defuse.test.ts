import { describe, expect, it } from "vitest";
import {
  correctCode,
  correctSequence,
  correctWireIndex,
  DEFUSE_SECONDS,
  DEFUSE_STRIKES,
  DefuseGame,
} from "../server/games/defuse";
import { defaultAvatar } from "../shared/avatars";
import type { ButtonColor, WireColor } from "../shared/protocol";

function makePlayers(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `玩家${index + 1}`,
    avatar: defaultAvatar(`玩家${index + 1}`),
    connected: true,
  }));
}

interface ModuleState {
  id: string;
  type: "wire" | "sequence" | "code";
  solved: boolean;
  wires?: WireColor[];
  buttons?: ButtonColor[];
  light?: ButtonColor;
  digits?: number[];
  entered: number[];
  progress: number;
}

function modulesOf(game: DefuseGame): ModuleState[] {
  return (game as unknown as { modules: ModuleState[] }).modules;
}

function holderOf(game: DefuseGame): string {
  return (game as unknown as { holderId: string }).holderId;
}

/** 不管这一局随机到什么模块，都制造一次失误 */
function strikeOnce(game: DefuseGame, holder: string, now: number): void {
  const modules = modulesOf(game);
  const wire = modules.find((module) => module.type === "wire" && !module.solved && module.wires);
  if (wire?.wires) {
    const correct = correctWireIndex(wire.wires);
    game.action(holder, { type: "cut", wireIndex: correct === 0 ? 1 : 0 }, now);
    return;
  }
  const code = modules.find((module) => module.type === "code" && !module.solved && module.digits);
  if (code?.digits) {
    const target = correctCode(code.digits);
    const wrong = target.map((digit, index) => (index === 0 ? (digit + 1) % 10 : digit));
    for (const digit of wrong) game.action(holder, { type: "dial", value: digit }, now);
    return;
  }
  const seq = modules.find(
    (module) => module.type === "sequence" && !module.solved && module.buttons && module.light,
  );
  if (seq?.buttons && seq.light) {
    const order = correctSequence(seq.buttons, seq.light);
    const wrongColor = seq.buttons.find((color) => color !== order[0]) ?? seq.buttons[0];
    game.action(holder, { type: "press", buttonIndex: seq.buttons.indexOf(wrongColor) }, now);
  }
}

/** 按规则解开当前还没完成的模块 */
function solveModules(game: DefuseGame, now: number): void {
  const holder = holderOf(game);
  for (const module of modulesOf(game)) {
    if (module.solved) continue;
    if (module.type === "wire" && module.wires) {
      game.action(holder, { type: "cut", wireIndex: correctWireIndex(module.wires) }, now);
    } else if (module.type === "sequence" && module.buttons && module.light) {
      const order = correctSequence(module.buttons, module.light);
      for (const color of order) {
        const index = module.buttons.indexOf(color);
        game.action(holder, { type: "press", buttonIndex: index }, now);
      }
    } else if (module.type === "code" && module.digits) {
      for (const digit of correctCode(module.digits)) {
        game.action(holder, { type: "dial", value: digit }, now);
      }
    }
  }
}

describe("合作拆弹", () => {
  it("开局 4 个模块、随机持弹者、3 次失误", () => {
    const game = new DefuseGame(makePlayers(3), 0);
    const view = game.viewFor(holderOf(game));
    expect(view.phase).toBe("playing");
    expect(view.modules).toHaveLength(4);
    expect(view.strikesAllowed).toBe(DEFUSE_STRIKES);
    expect(view.role).toBe("holder");
    expect(view.deadline).toBe(DEFUSE_SECONDS * 1000);
  });

  it("只有持弹者能操作，队员拿不到模块细节", () => {
    const game = new DefuseGame(makePlayers(3), 0);
    const holder = holderOf(game);
    const crew = ["p1", "p2", "p3"].find((id) => id !== holder) ?? "p1";
    expect(game.action(crew, { type: "cut", wireIndex: 0 }, 0)).toBe(false);
    const crewView = game.viewFor(crew);
    expect(crewView.role).toBe("crew");
    expect(crewView.modules.every((module) => module.detail === undefined)).toBe(true);
  });

  it("剪线规则表：三到六根各分支", () => {
    expect(correctWireIndex(["red", "blue", "yellow"])).toBe(0);
    expect(correctWireIndex(["blue", "yellow", "white"])).toBe(1);
    expect(correctWireIndex(["red", "blue", "yellow", "white"])).toBe(0);
    expect(correctWireIndex(["red", "red", "yellow", "white"])).toBe(1);
    expect(correctWireIndex(["black", "blue", "yellow", "red", "black"])).toBe(3);
    expect(correctWireIndex(["yellow", "blue", "yellow", "white", "black"])).toBe(3);
    expect(correctWireIndex(["blue", "red", "yellow", "white", "white"])).toBe(0);
    expect(correctWireIndex(["blue", "red", "yellow", "white", "black", "red"])).toBe(3);
  });

  it("顺序按键：有同色先从它开始，没有就按绿黄蓝红白", () => {
    expect(correctSequence(["red", "blue", "yellow"], "blue")).toEqual(["blue", "red", "yellow"]);
    expect(correctSequence(["red", "blue", "yellow"], "white")).toEqual(["yellow", "blue", "red"]);
  });

  it("密码规则：加 3，偶数位改成减 1", () => {
    expect(correctCode([1, 2, 3, 4])).toEqual([4, 1, 6, 3]);
    expect(correctCode([0, 9, 8, 5])).toEqual([9, 2, 7, 8]);
  });

  it("剪错扣一次失误并换新线，剪对完成模块", () => {
    const game = new DefuseGame(makePlayers(2), 0);
    const holder = holderOf(game);
    const wire = modulesOf(game).find((module) => module.type === "wire");
    if (!wire?.wires) return;
    const correct = correctWireIndex(wire.wires);
    const wrong = correct === 0 ? 1 : 0;
    game.action(holder, { type: "cut", wireIndex: wrong }, 100);
    expect(game.viewFor(holder).strikes).toBe(1);
    game.action(holder, { type: "cut", wireIndex: correctWireIndex(wire.wires ?? []) }, 200);
    expect(wire.solved).toBe(true);
  });

  it("按错顺序会重置并扣失误", () => {
    const game = new DefuseGame(makePlayers(2), 0);
    const holder = holderOf(game);
    const seq = modulesOf(game).find((module) => module.type === "sequence");
    if (!seq?.buttons || !seq.light) return;
    const order = correctSequence(seq.buttons, seq.light);
    const wrongColor = seq.buttons.find((color) => color !== order[0]) ?? seq.buttons[0];
    game.action(holder, { type: "press", buttonIndex: seq.buttons.indexOf(wrongColor) }, 100);
    expect(game.viewFor(holder).strikes).toBe(1);
    expect(seq.progress).toBe(0);
  });

  it("密码拨错可以重试，拨对完成", () => {
    const game = new DefuseGame(makePlayers(2), 0);
    const holder = holderOf(game);
    const code = modulesOf(game).find((module) => module.type === "code");
    if (!code?.digits) return;
    const target = correctCode(code.digits);
    for (const digit of [9, 9, 9, 9]) game.action(holder, { type: "dial", value: digit }, 100);
    expect(game.viewFor(holder).strikes).toBe(1);
    expect(code.entered).toEqual([]);
    for (const digit of target) game.action(holder, { type: "dial", value: digit }, 200);
    expect(code.solved).toBe(true);
  });

  it("4 个模块全解开即胜利", () => {
    const game = new DefuseGame(makePlayers(2), 0);
    solveModules(game, 100);
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("win");
    expect(game.outcome?.winnerIds).toHaveLength(2);
  });

  it("失误 3 次直接爆炸", () => {
    const game = new DefuseGame(makePlayers(2), 0);
    const holder = holderOf(game);
    for (let index = 0; index < DEFUSE_STRIKES; index += 1) {
      strikeOnce(game, holder, 100 + index);
      expect(game.viewFor(holder).strikes).toBe(index + 1);
    }
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("lose");
  });

  it("倒计时归零爆炸", () => {
    const game = new DefuseGame(makePlayers(2), 0);
    game.tick(DEFUSE_SECONDS * 1000 + 10);
    expect(game.phase).toBe("ended");
    expect(game.outcome?.result).toBe("lose");
  });
});
