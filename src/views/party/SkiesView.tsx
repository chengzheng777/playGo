import { useCallback, useEffect, useRef, useState } from "react";
import type { SkiesPlayerView, SkiesView } from "../../../shared/protocol";
import { stageSize, starts } from "../../../shared/skies/course";
import { encodeTick, SKIES_STEP, toBase64 } from "../../../shared/skies/log";
import { game, type Input, initial } from "../../../shared/skies/simulation";
import { createSkiesScene, type SkiesScene } from "../../scene/skies/client";
import { ScreenPlayer } from "../../scene/skies/screenPlayer";
import { type SkiesFrameState, store, useAppState } from "../../store";
import { PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

/**
 * 026 键盘天空竞速。
 *
 * 渲染直接用原作者的 Three.js 场景（`src/scene/skies`，MIT 代码 + 原作资源）。
 * - 手机：本地确定性模拟，自己的相机，其他玩家作为同场角色显示
 * - 大屏：默认跟拍某一位玩家（可点名字切换），拖动画面进入自由视角
 * 冲线时手机把输入日志交给服务端重放校验。
 */
export function SkiesGameView({ view }: { view: SkiesView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  if (!room || !you) return null;
  const { isHost, isScreen } = viewerOf(room, you);

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.players}
        isHost={isHost}
        emoji="⌨️"
        subtitle={`${view.round} 轮 · 最后一关 ${view.stageName}`}
      />
    );
  }

  if (isScreen) {
    return (
      <div className="party skies skies-screen">
        <PartyBar room={room} conn={state.conn} isScreen isHost={isHost} />
        <SkiesScreen view={view} frame={state.skiesFrame} />
      </div>
    );
  }

  return <SkiesPhone view={view} frame={state.skiesFrame} youId={you.id} />;
}

interface Hud {
  progress: number;
  time: number;
  deaths: number;
  done: boolean;
  dead: boolean;
  reviveLeft: number;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** 死亡后的复活窗口：这段时间点一下就能立刻复活，不点也会在倒计时结束时自动复活 */
const REVIVE_MS = 3_000;

function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** 圣诞皮肤：默认 12 月开启，用户点 🎄 会记住选择 */
function readXmas(): boolean {
  try {
    const stored = localStorage.getItem("skies:xmas");
    if (stored === "1") return true;
    if (stored === "0") return false;
  } catch {
    /* 隐私模式读不到 localStorage 也不影响玩 */
  }
  return new Date().getMonth() === 11;
}

function useXmas(): [boolean, (value: boolean) => void] {
  const [on, setOn] = useState(readXmas);
  const set = (value: boolean) => {
    setOn(value);
    try {
      localStorage.setItem("skies:xmas", value ? "1" : "0");
    } catch {
      /* ignore */
    }
  };
  return [on, set];
}

/** 同一条赛道上并排站：以「自己/跟拍对象」为基准给其他玩家一个横向偏移，免得完全重叠 */
function laneOffset(index: number, anchor: number): number {
  return clamp((index - anchor) * 0.7, -1.4, 1.4);
}

function SkiesPhone({
  view,
  frame,
  youId,
}: {
  view: SkiesView;
  frame: SkiesFrameState | null;
  youId: string;
}) {
  const now = useNow(useAppState().serverOffset);
  const me = view.players.find((player) => player.id === youId);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<SkiesScene | null>(null);
  const touch = useRef({ x: 0, y: 0, jump: false });
  const center = useRef<{ x: number; y: number; r: number } | null>(null);
  const frameRef = useRef<SkiesFrameState | null>(frame);
  const peersRef = useRef(new Map<string, ScreenPlayer>());
  const laneIndexRef = useRef(new Map<string, number>());
  const reviveTapRef = useRef(false);
  const [hud, setHud] = useState<Hud>({
    progress: 0,
    time: 0,
    deaths: 0,
    done: false,
    dead: false,
    reviveLeft: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [xmas, setXmas] = useXmas();

  const racing = view.phase === "race" && !!me && !me.eliminated;
  frameRef.current = frame;
  laneIndexRef.current = new Map(view.players.map((player, index) => [player.id, index]));

  const enterFullscreen = useCallback(async () => {
    const element = rootRef.current;
    if (!element) return;
    try {
      if (!document.fullscreenElement) {
        await element.requestFullscreen({ navigationUI: "hide" });
      }
    } catch {
      /* iOS Safari 不支持元素全屏，横屏提示仍然有效 */
    }
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (value: string) => Promise<void>;
      };
      await orientation.lock?.("landscape");
    } catch {
      /* 只有全屏下的 Android 允许锁定方向 */
    }
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!racing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;
    let scene: SkiesScene | null = null;
    let raf = 0;
    setLoading(true);

    const u = initial();
    let done = false;
    let deaths = 0;
    let dead = false;
    let reviveAt = 0;
    const sim = game(u, (kind, value) => {
      if (kind === "win" || kind === "complete") done = true;
      if (kind === "lose") {
        deaths += 1;
        dead = true;
        reviveTapRef.current = false;
        reviveAt = performance.now() + REVIVE_MS;
      }
      scene?.audio.event(kind, value, sim.p.key);
    });
    sim.reset(view.stage);

    const bytes: number[] = [];
    const keys = new Set<string>();
    let jumpEdge = false;
    let ticks = 0;
    let seq = 0;
    let last = performance.now();
    let acc = 0;
    let lastReport = 0;
    let lastHud = 0;
    let recenter = true;

    const readInput = (): Input => {
      const pad = touch.current;
      return {
        up: keys.has("ArrowUp") || keys.has("KeyW") || pad.y > 0 ? 1 : 0,
        down: keys.has("ArrowDown") || keys.has("KeyS") || pad.y < 0 ? 1 : 0,
        left: keys.has("ArrowLeft") || keys.has("KeyA") || pad.x < 0 ? 1 : 0,
        right: keys.has("ArrowRight") || keys.has("KeyD") || pad.x > 0 ? 1 : 0,
        slow: keys.has("ShiftLeft") || keys.has("ShiftRight"),
      };
    };

    const finish = () => {
      const time = ticks * SKIES_STEP;
      store.skiesProgress({
        round: view.round,
        seq: seq++,
        s: stageSize[view.stage],
        x: sim.p.x,
        y: 0,
        finished: true,
      });
      store.gameAction({
        type: "skies.finish",
        round: view.round,
        time,
        log: toBase64(Uint8Array.from(bytes)),
      });
      setHud((prev) => ({ ...prev, done: true, time, progress: 1, deaths }));
    };

    const loop = (stamp: number) => {
      if (disposed) return;
      const dt = Math.min(0.1, Math.max(0, (stamp - last) / 1000));
      last = stamp;
      acc += dt;
      if (dead && sim.p.loss === "" && (reviveTapRef.current || performance.now() >= reviveAt)) {
        dead = false;
        reviveTapRef.current = false;
      }
      let steps = 0;
      while (acc >= SKIES_STEP && steps < 6 && !done && ticks < 120 * 120) {
        const jump = dead ? false : jumpEdge || touch.current.jump;
        jumpEdge = false;
        touch.current.jump = false;
        // 复活等待期间照常推进物理并记录「无输入」，这样重放才能和客户端逐帧一致
        const input = dead ? { up: 0, down: 0, left: 0, right: 0, slow: false } : readInput();
        bytes.push(encodeTick(input, jump));
        if (jump) sim.jump();
        sim.advance(SKIES_STEP, input);
        acc -= SKIES_STEP;
        steps += 1;
        ticks += 1;
      }

      if (scene) {
        const crowd: unknown[] = [];
        const current = frameRef.current;
        if (current && current.round === view.round) {
          for (const item of current.players) {
            if (item.id === youId) continue;
            let peer = peersRef.current.get(item.id);
            if (!peer) {
              peer = new ScreenPlayer(view.stage);
              peersRef.current.set(item.id, peer);
            }
            const lane = laneIndexRef.current;
            peer.target(
              item.x + laneOffset(lane.get(item.id) ?? 0, lane.get(youId) ?? 0),
              item.y,
              starts[view.stage] + item.s,
            );
          }
        }
        for (const peer of peersRef.current.values()) {
          peer.update(dt);
          crowd.push(peer.p);
        }
        scene.audio.update(sim.p, false);
        scene.draw(sim.p, sim.time, dt, u, recenter, undefined, crowd);
        recenter = false;
      }

      const wall = performance.now();
      if (wall - lastReport > 100 && !done) {
        lastReport = wall;
        store.skiesProgress({
          round: view.round,
          seq: seq++,
          s: Math.max(0, sim.p.s - starts[view.stage]),
          x: sim.p.x,
          y: sim.p.y,
          finished: false,
        });
      }
      if (wall - lastHud > 120) {
        lastHud = wall;
        setHud((prev) => ({
          progress: Math.max(
            0,
            Math.min(1, (sim.p.s - starts[view.stage]) / stageSize[view.stage]),
          ),
          time: ticks * SKIES_STEP,
          deaths,
          done: prev.done || done,
          dead,
          reviveLeft: dead ? Math.max(0, Math.ceil((reviveAt - performance.now()) / 1000)) : 0,
        }));
      }

      if (done) {
        finish();
        return;
      }
      raf = requestAnimationFrame(loop);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        event.preventDefault();
        if (!event.repeat) jumpEdge = true;
        return;
      }
      if (event.code.startsWith("Arrow")) event.preventDefault();
      keys.add(event.code);
    };
    const onKeyUp = (event: KeyboardEvent) => keys.delete(event.code);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    void (async () => {
      try {
        scene = await createSkiesScene(canvas, u, { xmas });
      } catch (cause) {
        console.error(cause);
        setError("3D 资源加载失败，检查网络后重试");
        setLoading(false);
        return;
      }
      if (disposed) {
        scene.dispose();
        return;
      }
      sceneRef.current = scene;
      scene.resize();
      scene.audio.wake();
      setLoading(false);
      last = performance.now();
      raf = requestAnimationFrame(loop);
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      sceneRef.current = null;
      peersRef.current.clear();
      scene?.dispose();
      touch.current.x = 0;
      touch.current.y = 0;
      touch.current.jump = false;
    };
  }, [racing, view.round, view.stage, youId, xmas]);

  const countdown =
    view.deadline === null ? 0 : Math.max(0, Math.ceil((view.deadline - now) / 1000));
  const place = me?.place ?? null;

  if (me?.eliminated) {
    return (
      <div className="skies-full">
        <div className="skies-banner warn">你被淘汰了 · 看别人跑</div>
        <SkiesBoard view={view} frame={frame} />
      </div>
    );
  }

  return (
    <div
      className="skies-full"
      ref={rootRef}
      onPointerDownCapture={() => {
        if (!fullscreen) void enterFullscreen();
      }}
    >
      <canvas ref={canvasRef} className="skies-canvas" />
      <div className="skies-rotate">
        <span>把手机横过来</span>
        <small>横屏 + 全屏才是完整视野</small>
      </div>

      <div className="skies-top">
        <span className="skies-chip">
          第 {view.round}/{view.totalRounds} 轮 · {view.stageName}
        </span>
        <span className="skies-chip">
          {place === null ? "—" : `第 ${place} 名`} · {hud.time.toFixed(2)}s
        </span>
        <span className="skies-chip">
          剩余 {view.deadline === null ? "—" : clock(view.deadline - now)}
        </span>
        <span className="skies-chip grow">{Math.round(hud.progress * 100)}%</span>
        <button
          type="button"
          className="skies-icon"
          onClick={() => {
            void enterFullscreen();
          }}
        >
          {fullscreen ? "退出全屏" : "全屏"}
        </button>
        <button
          type="button"
          className="skies-icon"
          onClick={() => {
            sceneRef.current?.audio.toggle();
            setMuted((value) => !value);
          }}
        >
          {muted ? "🔇" : "🔊"}
        </button>
        <button
          type="button"
          className={`skies-icon${xmas ? " on" : ""}`}
          onClick={() => {
            setXmas(!xmas);
          }}
        >
          🎄
        </button>
      </div>

      {!racing && (
        <div className="skies-cover">
          <b>{view.phase === "countdown" ? `第 ${view.round} 轮` : "本轮结算"}</b>
          <span>
            {view.phase === "countdown"
              ? `${countdown}s 后开始 · 点击任意处全屏横屏`
              : view.stageName}
          </span>
        </div>
      )}

      {racing && !hud.done && (
        <>
          <div
            className="skies-pad"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              const box = event.currentTarget.getBoundingClientRect();
              center.current = {
                x: box.left + box.width / 2,
                y: box.top + box.height / 2,
                r: box.width * 0.36,
              };
            }}
            onPointerMove={(event) => {
              const spot = center.current;
              if (!spot) return;
              const dx = (event.clientX - spot.x) / spot.r;
              const dy = (spot.y - event.clientY) / spot.r;
              const length = Math.hypot(dx, dy) || 1;
              const strength = Math.min(1, length);
              touch.current.x = Math.abs(dx) < 0.18 ? 0 : (strength * dx) / length;
              touch.current.y = Math.abs(dy) < 0.18 ? 0 : (strength * dy) / length;
            }}
            onPointerUp={() => {
              touch.current.x = 0;
              touch.current.y = 0;
              center.current = null;
            }}
            onPointerCancel={() => {
              touch.current.x = 0;
              touch.current.y = 0;
              center.current = null;
            }}
          >
            <span>拖我跑</span>
          </div>
          <button
            type="button"
            className="skies-jump"
            onPointerDown={() => {
              touch.current.jump = true;
            }}
          >
            跳
          </button>
        </>
      )}

      {hud.dead && (
        <button
          type="button"
          className="skies-revive"
          onPointerDown={() => {
            reviveTapRef.current = true;
          }}
        >
          <b>{hud.reviveLeft > 0 ? hud.reviveLeft : "✓"}</b>
          <span>点一下立刻复活</span>
        </button>
      )}

      {hud.done && <div className="skies-banner">已冲线 {hud.time.toFixed(2)}s · 等其他人</div>}
      {loading && <div className="skies-banner">正在载入赛道…</div>}
      {hud.deaths > 0 && <div className="skies-deaths">摔了 {hud.deaths} 次</div>}
      {error && <div className="skies-banner warn">{error}</div>}
    </div>
  );
}

function SkiesScreen({ view, frame }: { view: SkiesView; frame: SkiesFrameState | null }) {
  const now = useNow(useAppState().serverOffset);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<SkiesFrameState | null>(frame);
  const focusRef = useRef<string | null>(null);
  const freeRef = useRef(false);
  const orbitRef = useRef({ yaw: 0, pitch: 0.24, dist: 7.4 });
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [free, setFree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [xmas, setXmas] = useXmas();
  const racing = view.phase === "race";

  const alive = view.players.filter((player) => !player.eliminated);
  const fallback = alive[0]?.id ?? null;
  const focus = focusId && alive.some((player) => player.id === focusId) ? focusId : fallback;

  frameRef.current = frame;
  focusRef.current = focus;
  freeRef.current = free;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !racing) return;

    let disposed = false;
    let scene: SkiesScene | null = null;
    let raf = 0;
    let last = performance.now();
    let recenter = true;
    const players = new Map<string, ScreenPlayer>();
    const save = { less: false, aura: 0, trail: 0, stage: view.stage };

    const playerOf = (id: string) => {
      let player = players.get(id);
      if (!player) {
        player = new ScreenPlayer(view.stage);
        players.set(id, player);
      }
      return player;
    };

    const loop = (stamp: number) => {
      if (disposed || !scene) return;
      const dt = Math.min(0.1, Math.max(0, (stamp - last) / 1000));
      last = stamp;

      const current = frameRef.current;
      if (current) {
        for (const item of current.players) {
          playerOf(item.id).target(item.x, item.y, starts[view.stage] + item.s);
        }
      }
      for (const player of players.values()) player.update(dt);

      const focused =
        (focusRef.current && players.get(focusRef.current)) || players.values().next().value;
      if (!focused) {
        raf = requestAnimationFrame(loop);
        return;
      }

      const crowd: unknown[] = [];
      const order = [...players.keys()];
      const anchor = Math.max(0, order.indexOf(focusRef.current ?? ""));
      for (const [id, player] of players) {
        if (id === focusRef.current) continue;
        crowd.push({
          ...player.p,
          x: player.p.x + laneOffset(order.indexOf(id), anchor),
        });
      }

      scene.setOrbit(freeRef.current ? orbitRef.current : null);
      scene.audio.update(focused.p, false);
      scene.draw(focused.p, stamp / 1000, dt, save, recenter, undefined, crowd);
      recenter = false;
      raf = requestAnimationFrame(loop);
    };

    void (async () => {
      try {
        scene = await createSkiesScene(canvas, save, { xmas });
      } catch (cause) {
        console.error(cause);
        setError("3D 资源加载失败");
        return;
      }
      if (disposed) {
        scene.dispose();
        return;
      }
      scene.resize();
      scene.audio.wake();
      raf = requestAnimationFrame(loop);
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      scene?.dispose();
    };
  }, [racing, view.stage, xmas]);

  const ranked = [...view.players]
    .filter((player) => !player.eliminated)
    .sort((a, b) => (b.progress ?? 0) - (a.progress ?? 0));
  const live = new Map(frame?.players.map((player) => [player.id, player]) ?? []);

  return (
    <div className="skies-screen-stage">
      <canvas
        ref={canvasRef}
        className="skies-canvas"
        onPointerDown={(event) => {
          dragRef.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
          if (!free) setFree(true);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) return;
          orbitRef.current.yaw -= (event.clientX - drag.x) * 0.006;
          orbitRef.current.pitch = clamp(
            orbitRef.current.pitch + (event.clientY - drag.y) * 0.004,
            0.06,
            1.35,
          );
          drag.x = event.clientX;
          drag.y = event.clientY;
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
        onWheel={(event) => {
          orbitRef.current.dist = clamp(
            orbitRef.current.dist * (1 + event.deltaY * 0.0012),
            3.2,
            18,
          );
        }}
      />
      <div className="skies-screen-hud">
        <div className="skies-screen-title">
          <b>{view.stageName}</b>
          <span>
            第 {view.round}/{view.totalRounds} 轮 · {view.phase === "race" ? "比赛中" : "准备"}
            {view.phase === "race" && view.deadline !== null
              ? ` · 剩余 ${clock(view.deadline - now)}`
              : ""}
            {free ? " · 自由视角（拖动转、滚轮缩放）" : " · 拖动画面可转视角"}
          </span>
        </div>
        <div className="skies-rank">
          {ranked.map((player) => (
            <button
              type="button"
              key={player.id}
              className={`skies-rank-row${player.id === focus ? " active" : ""}`}
              onClick={() => {
                setFocusId(player.id);
                setFree(false);
              }}
            >
              <span className="party-avatar sm">{player.avatar.text}</span>
              <span className="skies-name">{player.name}</span>
              <span className="skies-bar">
                <i
                  style={{
                    width: `${Math.round(
                      clamp(
                        Math.max(player.progress, (live.get(player.id)?.s ?? 0) / view.stageLength),
                        0,
                        1,
                      ) * 100,
                    )}%`,
                  }}
                />
              </span>
              {player.finished && player.time !== null ? (
                <span className="skies-time">{player.time.toFixed(2)}s</span>
              ) : (
                <span className="skies-time dim">
                  {Math.round(
                    Math.max(player.progress, (live.get(player.id)?.s ?? 0) / view.stageLength) *
                      view.stageLength,
                  )}
                  m
                </span>
              )}
            </button>
          ))}
          <div className="skies-cam-row">
            <span className="skies-hint">点名字跟拍某人</span>
            <button
              type="button"
              className={`skies-icon${xmas ? " on" : ""}`}
              onClick={() => {
                setXmas(!xmas);
              }}
            >
              🎄
            </button>
            <button
              type="button"
              className={`skies-icon${free ? " on" : ""}`}
              onClick={() => {
                setFree((value) => !value);
              }}
            >
              {free ? "跟随视角" : "自由视角"}
            </button>
          </div>
        </div>
      </div>
      {error && <div className="skies-banner warn">{error}</div>}
    </div>
  );
}

function SkiesBoard({ view, frame }: { view: SkiesView; frame: SkiesFrameState | null }) {
  const live = new Map(frame?.players.map((player) => [player.id, player]) ?? []);
  const rows = [...view.players]
    .filter((player) => !player.eliminated || view.phase !== "race")
    .sort((a, b) => {
      if (a.place !== null && b.place !== null) return a.place - b.place;
      if (a.place !== null) return -1;
      if (b.place !== null) return 1;
      return b.progress - a.progress;
    });

  return (
    <div className="skies-board">
      {rows.map((player) => (
        <BoardRow
          key={player.id}
          player={player}
          liveS={live.get(player.id)?.s ?? null}
          stageLength={view.stageLength}
        />
      ))}
    </div>
  );
}

function BoardRow({
  player,
  liveS,
  stageLength,
}: {
  player: SkiesPlayerView;
  liveS: number | null;
  stageLength: number;
}) {
  const progress = Math.max(player.progress, liveS === null ? 0 : liveS / stageLength);
  return (
    <div className={`skies-row${player.eliminated ? " out" : ""}`}>
      <span className="party-avatar sm">{player.avatar.text}</span>
      <span className="skies-name">{player.name}</span>
      {player.invalid && <span className="skies-tag warn">校验失败</span>}
      <span className="skies-bar">
        <i style={{ width: `${Math.round(clamp(progress, 0, 1) * 100)}%` }} />
      </span>
      <span className="skies-score">{player.score} 分</span>
    </div>
  );
}
