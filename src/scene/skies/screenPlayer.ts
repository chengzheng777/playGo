import { starts } from "../../../shared/skies/course";

/**
 * 大屏没有本地模拟，只有一个 10Hz 的位置帧。
 * 这里把帧插值成 60fps 的「合成 p」，喂给原版渲染器（它只认 sim 的 p 结构）。
 */
export class ScreenPlayer {
  x = 0;
  y = 0;
  s = 0;
  vx = 0;
  vs = 0;
  strides = 0;
  landed = -5;
  phaseLen = 0.72;

  private tx = 0;
  private ty = 0;
  private ts = 0;
  private readonly stage: number;
  private lastS: number;
  private lastX: number;

  constructor(stage: number) {
    this.stage = stage;
    this.s = starts[stage] ?? 0;
    this.lastS = this.s;
    this.lastX = 0;
    this.target(0, 0, this.s);
  }

  target(x: number, y: number, s: number): void {
    this.tx = x;
    this.ty = y;
    this.ts = s;
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-Math.max(0.0001, dt) * 14);
    this.x += (this.tx - this.x) * k;
    this.y += (this.ty - this.y) * k;
    this.s += (this.ts - this.s) * k;
    const safe = Math.max(dt, 1e-4);
    this.vx = (this.x - this.lastX) / safe;
    this.vs = (this.s - this.lastS) / safe;
    this.lastX = this.x;
    this.lastS = this.s;
    this.phaseLen = 0.48 + 0.106 * Math.max(0, this.vs);
    this.strides += Math.max(0, this.s - (this.lastS - this.vs * safe)) / this.phaseLen;
  }

  /** 渲染器认识的 p 结构 */
  get p() {
    return {
      x: this.x,
      y: this.y,
      s: this.s,
      vx: this.vx,
      vy: 0,
      vs: this.vs,
      stage: this.stage,
      ground: this.y <= 0.02,
      fresh: false,
      loss: "",
      chase: 0,
      cleared: false,
      struck: null,
      key: null,
      belt: 0,
      strides: this.strides,
      phaseLen: this.phaseLen,
      landed: this.landed,
      crash: null,
      contact: null,
      carry: 0,
      openS: null,
      openX: null,
    };
  }
}
