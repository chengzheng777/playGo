// Port of .tmp/keyboard-skies/src/simulation.js (verbatim logic, types only).

import type { Hazard, KeyCap } from "./course";
import {
  ahead,
  animateHazards,
  at,
  clamp,
  hazards,
  stageSize,
  starts,
  sweets,
  terrain,
} from "./course";

export interface User {
  speed: number;
  wins: number;
  stage: number;
  unlocked: number;
  step: number;
  trail: number;
  aura: number;
  rebirth: number;
  best: (number | null)[];
  ghosts: (unknown[] | null)[];
  race: boolean;
  sound: boolean;
  effects: boolean;
  music: number;
  keys: number;
  less: boolean;
  limit: number;
  auto: boolean;
  times: number;
}

export const trailColors: number[] = [0xffc35e, 0xff6392, 0x71ffdb, 0xddacff];

export const gain = (u: User): number => (u.step + 1) * (u.rebirth + 1) * (1 + u.trail + u.aura);

export function level(u: User): [number, number] {
  let x = u.speed,
    i = 1;
  while (i < 100 && x >= i * 5 + 10) {
    x -= i * 5 + 10;
    i++;
  }
  return [i, i === 100 ? 1 : x / (i * 5 + 10)];
}

export function maximum(u: User): number {
  const [l, f] = level(u);
  return Math.min(9.8, 3.95 + 0.53 * (l - 1 + f) + Math.sqrt(u.speed) * 0.053);
}

export interface Crash {
  drop: boolean;
  side: boolean;
  targetS: number;
  targetX: number;
  age: number;
  duration: number;
  x: number;
  s: number;
  y: number;
  dir: number;
  back: number;
  kick: number;
  forward: number;
  tilt: number;
  speed: number;
  bounced: boolean;
}

export interface Rival {
  x: number;
  y: number;
  s: number;
  vs: number;
  vx: number;
  ground: boolean;
}

export interface Player {
  x: number;
  y: number;
  s: number;
  vx: number;
  vy: number;
  vs: number;
  stage: number;
  ground: boolean;
  fresh: boolean;
  loss: string;
  chase: number;
  cleared: boolean;
  struck: number | null;
  key: KeyCap | null;
  belt: number;
  strides: number;
  phaseLen: number;
  landed: number;
  crash: Crash | null;
  contact: KeyCap | null;
  carry: number;
  openS: number | null;
  openX: number | null;
}

export interface Input {
  up: number;
  down: number;
  left: number;
  right: number;
  slow: boolean;
}

export interface Game {
  p: Player;
  rival(): Rival | undefined;
  advance(seconds: number, input: Input): void;
  reset(i?: number): void;
  jump(): void;
  train(yes: boolean): void;
  readonly time: number;
  readonly timer: number;
  readonly training: boolean;
}

export function initial(): User {
  return {
    speed: 0,
    wins: 0,
    stage: 0,
    unlocked: 0,
    step: 0,
    trail: 0,
    aura: 0,
    rebirth: 0,
    best: [],
    ghosts: [],
    race: true,
    sound: true,
    effects: true,
    music: 55,
    keys: 32,
    less: !!(globalThis as { matchMedia?: (query: string) => { matches: boolean } }).matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches,
    limit: 100,
    auto: false,
    times: 0,
  };
}

export function game(u: User, notify: (kind: string, value?: unknown) => void = () => {}): Game {
  const p = {} as Player;
  let lastKey: KeyCap | null = null,
    buffer = 0,
    coyote = 0,
    walk = 0,
    lastStep = 0,
    t = 0,
    training = false,
    fallDelay = 0,
    runTime = 0,
    started = false,
    trail = 0;
  let recording: number[] = [];

  function sample() {
    if (!started || runTime > 120 || p.loss) return;
    if (recording.length / 3 <= runTime * 16)
      recording.push(
        Math.round(p.x * 100),
        Math.round(p.y * 100),
        Math.round((p.s - starts[p.stage]) * 100),
      );
  }
  function rival(): Rival | undefined {
    const track = u.ghosts[p.stage] as number[] | null,
      f = runTime * 16;
    if (!u.race || !track || !started || f >= track.length / 3 - 1 || training || p.loss) return;
    const a = Math.floor(f),
      b = a * 3;
    const read = (i: number) => (track[b + i] + (track[b + 3 + i] - track[b + i]) * (f - a)) * 0.01;
    return {
      x: read(0),
      y: read(1),
      s: starts[p.stage] + read(2),
      vs: (track[b + 5] - track[b + 2]) * 0.16,
      vx: (track[b + 3] - track[b]) * 0.16,
      ground: read(1) < 0.08,
    };
  }
  function reset(start = u.stage) {
    recording = [];
    const i = clamp(start, 0, 14);
    Object.assign(p, {
      x: 0,
      y: 0,
      s: starts[i],
      vx: 0,
      vy: 0,
      vs: 0,
      stage: i,
      ground: true,
      fresh: true,
      loss: "",
      chase: 0,
      cleared: false,
      struck: null,
      key: null,
      belt: 0,
      strides: 0,
      phaseLen: 0.72,
      landed: -5,
      crash: null,
      contact: null,
      carry: 0,
      openS: null,
      openX: null,
    });
    for (const b of sweets) if (b.i === i) b.taken = false;
    for (let r = starts[i] - 2; r < starts[i + 1]; r++)
      for (const k of terrain[r]?.keys || []) {
        k.hit = -10;
      }
    training = false;
    u.stage = i;
    lastKey = null;
    buffer = walk = 0;
    coyote = 0.11;
    lastStep = 0;
    trail = 0;
    runTime = 0;
    started = false;
    fallDelay = 0;
    notify("reset", i);
  }
  reset();
  function jump() {
    buffer = 0.196;
  }
  function earn(n: number) {
    const old = level(u)[0];
    u.speed += n;
    notify("step", n);
    const now = level(u)[0];
    if (now !== old) notify("level", now);
  }
  function plant(dist: number, speed: number, key: KeyCap | null, impact = false) {
    if (!speed && !impact) return;
    p.phaseLen = 0.48 + 0.106 * speed;
    const was = Math.floor(p.strides);
    if (impact) {
      p.strides = was + 1;
      p.landed = t;
    } else p.strides += dist / p.phaseLen;
    if (p.strides >= was + 1) {
      p.contact = key;
      if (key) {
        key.touchX = p.x - key.x;
        if (impact || t - key.hit > 0.083) key.hit = t;
      }
      notify(impact ? "land" : "foot", key);
    }
  }
  function lose(why: string, obstacle?: Hazard) {
    if (p.loss) return;
    p.loss = why;
    const drop = why === "Missed the keys",
      targetS = p.openS ?? Math.round(p.s),
      row = terrain[targetS];
    const dir = Math.sign(p.x - (obstacle?.cx ?? 0)) || Math.sign(p.vx) || 1;
    const side = drop && row && !row.skip && Math.abs((p.openX ?? p.x) - row.mid) > row.half + 0.49;
    fallDelay = drop ? 1.28 : 1.34;
    const s0 = p.s;
    const kick = obstacle?.type === "roll" ? 0.71 : 0.33;
    const floor = at(p.x + kick * dir, s0 - 1.21);
    p.crash = {
      drop,
      side,
      targetS,
      targetX: row?.split ? row.mid : (p.openX ?? p.x),
      age: 0,
      duration: fallDelay,
      x: p.x,
      s: p.s,
      y: p.y,
      dir,
      back: floor ? 1.21 : 0.46,
      kick: floor ? kick : 0,
      forward: clamp(p.vs * 0.084, -0.28, 0.28),
      tilt: Math.atan2(-p.vx, p.vs),
      speed: Math.abs(p.vy),
      bounced: false,
    };
    p.key = null;
    p.contact = null;
    p.vs = p.vx = 0;
    p.ground = false;
    notify("lose", why);
  }
  function win() {
    const i = p.stage;
    const reward = (Math.floor(i / 5) + 1) * (1 + (i % 5));
    const best = u.best[i];
    if (!best || runTime < best) {
      u.best[i] = runTime;
      u.ghosts[i] = runTime <= 120 ? recording : null;
    }
    recording = [];
    u.wins += reward;
    const report = { i, reward, runTime, record: !!best && best > runTime };
    if (i === 14) {
      u.times++;
      u.stage = 14;
      reset(14);
      notify("complete", report);
      return;
    }
    u.stage = p.stage = i + 1;
    u.unlocked = Math.max(i + 1, u.unlocked);
    p.chase = 0;
    p.cleared = false;
    p.struck = null;
    runTime = 0;
    started = true;
    for (const b of sweets) if (b.i === i + 1) b.taken = false;
    for (let r = starts[i + 1]; r < starts[i + 2]; r++)
      for (const k of terrain[r].keys) {
        k.hit = -10;
      }
    notify("win", report);
  }
  function train(yes: boolean) {
    p.belt = 0;
    training = yes;
    walk = 0;
    p.fresh = !yes;
    p.vx = 0;
    p.vs = 0;
  }
  function step(dt: number, input: Input) {
    t += dt;
    animateHazards(t);
    if (p.loss) {
      const c = p.crash as Crash;
      c.age += dt;
      const a = c.age;
      if (c.drop) {
        p.y = c.y - Math.min(1.64, c.speed * 0.19) * a - 6.5 * a * a;
        p.x =
          c.x +
          (c.side
            ? c.dir * 1.25 * (1 - Math.exp(-3 * a))
            : (c.targetX - c.x) * (1 - Math.exp(-14 * a)));
        p.s = c.s + (c.side ? c.forward * a : (c.targetS - c.s) * (1 - Math.exp(-14 * a)));
      } else {
        const f = clamp((a - 0.046) / 0.6, 0, 1);
        p.s = c.s - c.back * (1 - (1 - f) ** 2);
        p.x = c.x + c.kick * (1 - (1 - f) ** 2);
        p.y = c.y * (1 - f) + 3.18 * f * (1 - f);
        if (f === 1) {
          if (!c.bounced) {
            c.bounced = true;
            const landing = at(p.x, p.s);
            if (landing) landing.hit = t;
            notify("thud");
          }
          const rebound = clamp((a - 0.646) / 0.245, 0, 1);
          p.y = 0.544 * rebound * (1 - rebound);
        }
      }
      fallDelay -= dt;
      if (fallDelay <= 0) reset();
      return;
    }
    const k = starts[p.stage],
      length = stageSize[p.stage],
      rels = p.s - k;
    const sx = +input.right - +input.left,
      sw = +input.up - +input.down;
    const v = ((maximum(u) * u.limit) / 100) * (input.slow ? 0.48 : 1);
    if (training) {
      p.vs = v;
      plant(v * dt, v, at(0, k));
      walk += v * dt;
      p.belt += dt * v;
      if (walk >= 0.68) {
        walk -= 0.68;
        earn(gain(u));
        (at(0, k) as KeyCap).hit = t;
        p.key = at(0, k);
      }
      return;
    }
    if (sw || sx || buffer > 0) {
      p.fresh = false;
      started = true;
    }
    if (started) runTime += dt;
    sample();
    const z = u.auto && started ? (input.down ? 0 : 1) : sw;
    const mag = Math.max(Math.hypot(sx, z), 1);
    const approach = (x: number, w: number) => x + clamp(w - x, -dt * 58, dt * 58);
    p.vx = approach(p.vx, (v * sx) / mag);
    p.vs = approach(p.vs, (v * z) / mag);
    if (p.ground) coyote = 0.18;
    else coyote -= dt;
    if (buffer > 0 && coyote > 0) {
      if (p.y < 0) {
        p.y = 0;
        p.openS = p.openX = null;
      }
      const gap = ahead(p);

      if (gap && gap.lip - p.s < 1.52 && p.vs > 0)
        p.carry = clamp((gap.end - p.s + 0.21) / 0.7, 0, 5.3);
      p.vy = 8.14;
      p.ground = false;
      coyote = buffer = 0;
      notify("jump");
    }
    buffer -= dt;
    if (!p.ground && p.carry && z > 0) p.vs = Math.max(p.vs, p.carry);
    p.s += p.vs * dt;
    p.x += p.vx * dt;
    if (p.s < k - 0.35) {
      p.s = k - 0.35;
      p.vs = 0;
    }
    let key = at(p.x, p.s);
    const prevY = p.y;
    p.vy -= dt * 21.5;
    p.y += dt * p.vy;
    const land = key && p.vy <= 0 && p.y <= 0.001 && prevY >= -0.035;
    if (
      !key &&
      p.vs > 0 &&
      p.vy < -5 &&
      prevY >= -0.035 &&
      p.y < 0.001 &&
      terrain[Math.round(p.s)]?.skip
    ) {
      const landing = at(p.x, p.s + 0.235);
      if (landing) {
        p.s = landing.s - 0.491;
        key = landing;
      }
    }
    if (!key && p.y < 0.02 && prevY >= -0.04 && p.openS === null) {
      p.openS = Math.round(p.s);
      p.openX = p.x;
    }
    if (land) {
      p.carry = 0;
      p.openS = p.openX = null;
      const impact = !p.ground;
      if (impact) {
        p.key = key;
        walk = 0.68;
      }
      p.y = p.vy = 0;
      p.ground = true;
      p.key = key;
      const distance = Math.hypot(p.vx, p.vs) * dt;
      if (key !== lastKey || impact) {
        if (!p.fresh) {
          const cap = key as KeyCap;
          cap.hit = t;
          cap.touchX = p.x - cap.x;
        }
        lastKey = key;
      }
      plant(distance, distance / dt, key, impact);
      walk += distance;
      if (walk >= 0.68 && t - lastStep > 0.042) {
        lastStep = t;
        walk -= 0.68;
        earn(gain(u));
      }
    } else {
      p.ground = false;
      p.key = null;
      lastKey = null;
    }
    if (p.y < -0.235 && coyote <= 0) {
      lose("Missed the keys");
      return;
    }
    if (p.s >= k + length - 0.05 && p.y >= -0.01 && Math.abs(p.x) < 3.57) {
      win();
      return;
    }
    if (p.s > k + length + 0.02) {
      lose("Aim for the arch");
      return;
    }
    for (const h of hazards) {
      if (h.i !== p.stage || Math.abs(p.s - h.s) > 1.1) continue;
      const dx = Math.abs(p.x - h.cx),
        ds = Math.abs(p.s - h.s);
      if (h.type === "roll") {
        const r = Math.hypot(dx, ds, Math.max(0, p.y + 0.13 - 0.65));
        if (r < 0.838) {
          lose("Peppermint collision", h);
          return;
        }
      } else if (
        ds < 0.548 &&
        dx < (h.n as number) * 0.5 + 0.135 &&
        p.y < (h.h as number) + h.y - 0.022 &&
        p.y + 1.14 > h.y
      ) {
        lose(
          (
            {
              strike: "Jump or dodge the strike",
              spindle: "Jump over the roll",
              rotor: "Dodge the wheels",
            } as Record<string, string>
          )[h.type] || ((h.h as number) > 1 ? "Dodge the chocolate" : "Jump over the chocolate"),
          h,
        );
        return;
      }
    }
    for (const b of sweets) {
      if (
        b.i === p.stage &&
        !b.taken &&
        Math.abs(p.s - b.s) < 0.44 &&
        Math.abs(p.x - b.x) < 0.555 &&
        p.y < 0.95
      ) {
        b.taken = true;
        earn(gain(u) * 3);
        notify("sweet", b);
      }
    }
    if (!u.less && (p.vs > 1.8 || Math.abs(p.vx) > 1.8)) {
      trail -= dt;
      if (trail <= 0) {
        trail = 0.06;
        notify("trail");
      }
    }
    if (p.stage % 5 === 4 && started) {
      const mark = length - (p.s - k);
      if (mark < 6.8 && !p.cleared) {
        p.cleared = true;
        notify("defeat");
      }
      for (const h of hazards) {
        if (
          h.i === p.stage &&
          h.type === "strike" &&
          p.s > h.s - 1.15 &&
          p.s < h.s &&
          p.struck !== h.s
        ) {
          p.struck = h.s;
          notify("strike", h.cx - p.x);
        }
      }
      p.chase = Math.max(0, (runTime - 2.4) * (2.52 + p.stage * 0.134));
      if (p.chase > 0 && p.chase >= rels + 0.1) lose("The storm caught up");
    }
  }
  function advance(seconds: number, input: Input) {
    const count = Math.max(1, Math.ceil(seconds * 120));
    for (let j = 0; j < count; j++) step(seconds / count, input);
  }
  return {
    p,
    rival,
    advance,
    reset,
    jump,
    train,
    get time() {
      return t;
    },
    get timer() {
      return runTime;
    },
    get training() {
      return training;
    },
  };
}
