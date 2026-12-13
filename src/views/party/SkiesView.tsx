import { useEffect, useRef, useState } from "react";
import type { SkiesPlayerView, SkiesView } from "../../../shared/protocol";
import { stageSize, starts } from "../../../shared/skies/course";
import { encodeTick, SKIES_STEP, toBase64 } from "../../../shared/skies/log";
import { game, type Input, initial } from "../../../shared/skies/simulation";
import { createSkiesScene, type SkiesScene } from "../../scene/skiesScene";
import { type SkiesFrameState, store, useAppState } from "../../store";
import { PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

/**
 * 026 键盘天空竞速。
 *
 * 手机端本地跑确定性模拟（零延迟手感），每 100ms 上报一次进度给大屏；
 * 冲线时把整段输入日志交给服务端重放校验。大屏只做排行榜与进度条。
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

  return (
    <div className={`party skies${isScreen ? " screen-mode" : " phone-mode"}`}>
      <PartyBar room={room} conn={state.conn} isScreen={isScreen} isHost={isHost} />
      <main className="party-main skies-main">
        <div className="party-row">
          <span className="party-pill">
            第 {view.round} / {view.totalRounds} 轮
          </span>
          <span className="party-pill accent">{view.stageName}</span>
          <span className="party-pill">
            {view.players.filter((player) => !player.eliminated).length} 人参赛
          </span>
          {view.phase === "result" && <span className="party-pill warn">本轮结算</span>}
        </div>
        {isScreen ? (
          <SkiesBoard view={view} frame={state.skiesFrame} big />
        ) : (
          <SkiesPhone view={view} frame={state.skiesFrame} youId={you.id} />
        )}
      </main>
    </div>
  );
}

interface Hud {
  progress: number;
  time: number;
  deaths: number;
  done: boolean;
  error: string | null;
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const touch = useRef({ x: 0, y: 0, jump: false });
  const center = useRef<{ x: number; y: number; r: number } | null>(null);
  const [hud, setHud] = useState<Hud>({
    progress: 0,
    time: 0,
    deaths: 0,
    done: false,
    error: null,
  });

  const racing = view.phase === "race" && !!me && !me.eliminated;

  useEffect(() => {
    if (!racing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let scene: SkiesScene;
    try {
      scene = createSkiesScene(canvas);
    } catch {
      setHud((prev) => ({ ...prev, error: "这个浏览器不支持 WebGL2，换台设备试试" }));
      return;
    }
    const rect = canvas.getBoundingClientRect();
    scene.resize(rect.width, rect.height);
    const observer = new ResizeObserver(() => {
      const box = canvas.getBoundingClientRect();
      scene.resize(box.width, box.height);
    });
    observer.observe(canvas);

    const u = initial();
    let done = false;
    let deaths = 0;
    const sim = game(u, (kind) => {
      if (kind === "win" || kind === "complete") done = true;
      if (kind === "lose") deaths += 1;
    });
    sim.reset(view.stage);

    const bytes: number[] = [];
    const keys = new Set<string>();
    let jumpEdge = false;
    let ticks = 0;
    let seq = 0;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let lastReport = 0;
    let lastHud = 0;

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
      setHud((prev) => ({
        ...prev,
        done: true,
        time,
        progress: 1,
        deaths: Math.max(prev.deaths, deaths),
      }));
    };

    const loop = (stamp: number) => {
      const dt = Math.min(0.1, Math.max(0, (stamp - last) / 1000));
      last = stamp;
      acc += dt;
      let steps = 0;
      while (acc >= SKIES_STEP && steps < 6 && !done && ticks < 120 * 60) {
        const jump = jumpEdge || touch.current.jump;
        jumpEdge = false;
        touch.current.jump = false;
        const input = readInput();
        bytes.push(encodeTick(input, jump));
        if (jump) sim.jump();
        sim.advance(SKIES_STEP, input);
        acc -= SKIES_STEP;
        steps += 1;
        ticks += 1;
      }

      scene.render({
        stage: view.stage,
        x: sim.p.x,
        y: sim.p.y,
        s: sim.p.s,
        speed: sim.p.vs,
        time: ticks * SKIES_STEP,
      });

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
        setHud({
          progress: Math.max(
            0,
            Math.min(1, (sim.p.s - starts[view.stage]) / stageSize[view.stage]),
          ),
          time: ticks * SKIES_STEP,
          deaths,
          done: false,
          error: null,
        });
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
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      scene.dispose();
      touch.current.x = 0;
      touch.current.y = 0;
      touch.current.jump = false;
    };
  }, [racing, view.round, view.stage]);

  const countdown =
    view.deadline === null ? 0 : Math.max(0, Math.ceil((view.deadline - now) / 1000));

  if (me?.eliminated) {
    return (
      <>
        <div className="skies-banner warn">你被淘汰了 · 看别人跑</div>
        <SkiesBoard view={view} frame={frame} />
      </>
    );
  }

  return (
    <>
      <div className="skies-stage">
        {racing ? (
          <canvas ref={canvasRef} className="skies-canvas" />
        ) : (
          <div className="skies-cover">
            <b>{view.phase === "countdown" ? "准备" : "结算中"}</b>
            <span>{view.phase === "countdown" ? "开始了就冲" : "看大屏"}</span>
          </div>
        )}
        <div className="skies-hud">
          <span>⌨️ {view.stageName}</span>
          <span>
            {hud.done ? "已冲线" : `${Math.round(hud.progress * 100)}%`} · {hud.time.toFixed(2)}s
          </span>
          {hud.deaths > 0 && <span className="skies-deaths">摔了 {hud.deaths} 次</span>}
        </div>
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
                  r: box.width * 0.34,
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
        {hud.error && <div className="skies-banner warn">{hud.error}</div>}
      </div>
      <div className="party-hint">
        {view.phase === "countdown"
          ? `第 ${view.round} 轮 ${view.stageName} · ${countdown}s 后开始`
          : "方向键 / WASD 跑，空格跳，Shift 减速；掉下去会回到起点，但会浪费时间"}
      </div>
      <SkiesBoard view={view} frame={frame} mineId={youId} compact />
    </>
  );
}

function SkiesBoard({
  view,
  frame,
  mineId,
  big = false,
  compact = false,
}: {
  view: SkiesView;
  frame: SkiesFrameState | null;
  mineId?: string;
  big?: boolean;
  compact?: boolean;
}) {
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
    <div className={`skies-board${big ? " big" : ""}${compact ? " compact" : ""}`}>
      {rows.map((player) => (
        <BoardRow
          key={player.id}
          player={player}
          live={live.get(player.id)}
          mine={player.id === mineId}
          stageLength={view.stageLength}
        />
      ))}
    </div>
  );
}

function BoardRow({
  player,
  live,
  mine,
  stageLength,
}: {
  player: SkiesPlayerView;
  live: { s: number; finished: boolean } | undefined;
  mine: boolean;
  stageLength: number;
}) {
  const progress = Math.max(player.progress, live ? Math.min(1, live.s / stageLength) : 0);
  return (
    <div className={`skies-row${mine ? " mine" : ""}${player.eliminated ? " out" : ""}`}>
      <span className="party-avatar sm">{player.avatar.text}</span>
      <span className="skies-name">{player.name}</span>
      {player.eliminated && <span className="skies-tag">淘汰</span>}
      {player.invalid && <span className="skies-tag warn">校验失败</span>}
      {player.finished && player.time !== null && (
        <span className="skies-time">{player.time.toFixed(2)}s</span>
      )}
      <span className="skies-bar">
        <i style={{ width: `${Math.round(progress * 100)}%` }} />
      </span>
      <span className="skies-score">{player.score} 分</span>
    </div>
  );
}
