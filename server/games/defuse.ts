import type {
  ButtonColor,
  DefuseCodeDetail,
  DefuseDetail,
  DefuseModuleType,
  DefuseModuleView,
  DefuseSequenceDetail,
  DefuseView,
  DefuseWireDetail,
  GameOutcome,
  PartyGameAction,
  WireColor,
} from "../../shared/protocol";
import {
  type PartyGame,
  type PartyParticipant,
  pickOne,
  shuffle,
  toPartyPlayerView,
} from "./party";

export const DEFUSE_SECONDS = 300;
export const DEFUSE_STRIKES = 3;
export const DEFUSE_MODULE_COUNT = 4;

const WIRE_COLORS: WireColor[] = ["red", "blue", "yellow", "white", "black"];
const BUTTON_COLORS: ButtonColor[] = ["red", "blue", "yellow", "green", "white"];
const PRIORITY: ButtonColor[] = ["red", "blue", "yellow", "green", "white"];
const ALT_PRIORITY: ButtonColor[] = ["green", "yellow", "blue", "red", "white"];

interface ModuleState {
  id: string;
  type: DefuseModuleType;
  solved: boolean;
  wires?: WireColor[];
  buttons?: ButtonColor[];
  light?: ButtonColor;
  digits?: number[];
  entered: number[];
  progress: number;
}

/** 手册规则（客户端只做展示，判定全在服务端） */
export function correctWireIndex(wires: WireColor[]): number {
  const reds = wires.map((color, index) => (color === "red" ? index : -1)).filter((i) => i >= 0);
  if (wires.length === 3) return reds.length > 0 ? reds[reds.length - 1] : 1;
  if (wires.length === 4) {
    if (reds.length === 1) return 0;
    if (reds.length >= 2) return reds[reds.length - 1];
    return 1;
  }
  if (wires.length === 5) {
    if (wires[wires.length - 1] === "black") return 3;
    if (reds.length === 1) return 0;
    return 1;
  }
  const yellows = wires.filter((color) => color === "yellow").length;
  if (yellows === 0) return 2;
  if (yellows === 1) return 3;
  return 5;
}

export function correctSequence(buttons: ButtonColor[], light: ButtonColor): ButtonColor[] {
  const same = buttons.indexOf(light);
  if (same >= 0) {
    const rest = buttons
      .filter((_, index) => index !== same)
      .sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b));
    return [buttons[same], ...rest];
  }
  return [...buttons].sort((a, b) => ALT_PRIORITY.indexOf(a) - ALT_PRIORITY.indexOf(b));
}

export function correctCode(digits: number[]): number[] {
  return digits.map((digit) => (digit % 2 === 0 ? (digit + 9) % 10 : (digit + 3) % 10));
}

/**
 * 019 合作拆弹 · 服务端权威规则。
 *
 * 一人持弹、其他人查大屏手册。4 个模块、5 分钟、3 次失误；
 * 持弹者只看得到实例，规则只写在客户端手册里（公开内容）。
 */
export class DefuseGame implements PartyGame {
  readonly gameId = "defuse" as const;
  phase: "playing" | "ended" = "playing";
  outcome?: GameOutcome;

  private readonly players: PartyParticipant[];
  private readonly holderId: string;
  private modules: ModuleState[] = [];
  private strikes = 0;
  private readonly deadline: number;
  private eventId = 0;
  private lastEvent: { id: number; text: string } | null = null;

  constructor(players: PartyParticipant[], now: number) {
    this.players = players.map((player) => ({ ...player }));
    this.holderId = pickOne(this.players).id;
    for (let index = 0; index < DEFUSE_MODULE_COUNT; index += 1) {
      this.modules.push(this.newModule(`m${index + 1}`, pickOne(["wire", "sequence", "code"])));
    }
    this.deadline = now + DEFUSE_SECONDS * 1000;
  }

  viewFor(playerId: string): DefuseView {
    const isHolder = playerId === this.holderId;
    return {
      gameId: this.gameId,
      phase: this.phase,
      role: isHolder ? "holder" : "crew",
      modules: this.modules.map((module) => this.moduleView(module, isHolder)),
      players: this.players.map(toPartyPlayerView),
      holderId: this.holderId,
      deadline: this.deadline,
      strikes: this.strikes,
      strikesAllowed: DEFUSE_STRIKES,
      solvedCount: this.modules.filter((module) => module.solved).length,
      lastEvent: this.lastEvent,
      outcome: this.outcome,
    };
  }

  action(playerId: string, action: PartyGameAction, _now: number): boolean {
    if (this.phase !== "playing") return false;
    if (playerId !== this.holderId) return false;

    if (action.type === "cut") {
      const module = this.modules.find((item) => item.type === "wire" && !item.solved);
      if (!module?.wires) return false;
      const index = (action as { wireIndex: number }).wireIndex;
      if (index < 0 || index >= module.wires.length) return false;
      if (index === correctWireIndex(module.wires)) {
        this.solve(module, "剪对了");
      } else {
        module.wires = this.randomWires();
        this.strike("剪错了，模块换成新的");
      }
      return true;
    }

    if (action.type === "press") {
      const module = this.modules.find((item) => item.type === "sequence" && !item.solved);
      if (!module?.buttons || !module.light) return false;
      const index = (action as { buttonIndex: number }).buttonIndex;
      if (index < 0 || index >= module.buttons.length) return false;
      const order = correctSequence(module.buttons, module.light);
      if (module.buttons[index] === order[module.progress]) {
        module.progress += 1;
        if (module.progress >= order.length) this.solve(module, "顺序按对了");
      } else {
        module.buttons = this.randomButtons();
        module.light = pickOne(BUTTON_COLORS);
        module.progress = 0;
        this.strike("按错顺序，模块换成新的");
      }
      return true;
    }

    if (action.type === "dial") {
      const module = this.modules.find((item) => item.type === "code" && !item.solved);
      if (!module) return false;
      const value = (action as { value: number }).value;
      if (module.entered.length >= 4) return false;
      module.entered.push(value);
      if (module.entered.length >= 4) this.submitCode(module);
      return true;
    }

    if (action.type === "submit") {
      const module = this.modules.find((item) => item.type === "code" && !item.solved);
      if (!module) return false;
      if (module.entered.length < 4) return false;
      this.submitCode(module);
      return true;
    }

    return false;
  }

  tick(now: number): boolean {
    if (this.phase !== "playing" || now < this.deadline) return false;
    this.finish({ result: "lose", winnerIds: [] }, "时间到，炸弹炸了");
    return true;
  }

  setConnected(playerId: string, connected: boolean): boolean {
    const player = this.players.find((item) => item.id === playerId);
    if (!player || player.connected === connected) return false;
    player.connected = connected;
    return true;
  }

  private submitCode(module: ModuleState): void {
    if (!module.digits) return;
    const target = correctCode(module.digits);
    if (module.entered.join("") === target.join("")) {
      this.solve(module, "密码对了");
      return;
    }
    module.entered = [];
    this.strike("密码不对，可以再试");
  }

  private solve(module: ModuleState, text: string): void {
    module.solved = true;
    this.eventId += 1;
    this.lastEvent = { id: this.eventId, text };
    if (this.modules.every((item) => item.solved)) {
      this.finish(
        { result: "win", winnerIds: this.players.map((player) => player.id) },
        "拆弹成功",
      );
    }
  }

  private strike(text: string): void {
    this.strikes += 1;
    this.eventId += 1;
    this.lastEvent = { id: this.eventId, text };
    if (this.strikes >= DEFUSE_STRIKES)
      this.finish({ result: "lose", winnerIds: [] }, "失误太多，炸弹炸了");
  }

  private finish(outcome: GameOutcome, text: string): void {
    this.phase = "ended";
    this.outcome = outcome;
    this.eventId += 1;
    this.lastEvent = { id: this.eventId, text };
  }

  private moduleView(module: ModuleState, isHolder: boolean): DefuseModuleView {
    let detail: DefuseDetail | undefined;
    if (isHolder && !module.solved) {
      if (module.type === "wire" && module.wires) {
        detail = { wires: [...module.wires] } satisfies DefuseWireDetail;
      } else if (module.type === "sequence" && module.buttons && module.light) {
        detail = {
          buttons: [...module.buttons],
          light: module.light,
        } satisfies DefuseSequenceDetail;
      } else if (module.type === "code" && module.digits) {
        detail = {
          digits: [...module.digits],
          entered: [...module.entered],
        } satisfies DefuseCodeDetail;
      }
    }
    return { id: module.id, type: module.type, solved: module.solved, detail };
  }

  private newModule(id: string, type: DefuseModuleType): ModuleState {
    const base: ModuleState = { id, type, solved: false, entered: [], progress: 0 };
    if (type === "wire") base.wires = this.randomWires();
    if (type === "sequence") {
      base.buttons = this.randomButtons();
      base.light = pickOne(BUTTON_COLORS);
    }
    if (type === "code") {
      base.digits = Array.from({ length: 4 }, () => Math.floor(Math.random() * 10));
    }
    return base;
  }

  private randomWires(): WireColor[] {
    const count = 3 + Math.floor(Math.random() * 4);
    return Array.from({ length: count }, () => pickOne(WIRE_COLORS));
  }

  private randomButtons(): ButtonColor[] {
    return shuffle(BUTTON_COLORS).slice(0, 3);
  }
}
