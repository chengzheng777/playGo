import type { SyncTapView } from "../../../shared/protocol";
import { store, useAppState } from "../../store";
import { fmtClock, PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

const LEVEL_HINT: Record<string, string> = {
  countdown: "准备…",
  ready: "别急，还没到",
  window: "按！",
  result: "结算",
};

export function SyncTapGameView({ view }: { view: SyncTapView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  const now = useNow(state.serverOffset);

  if (!room || !you) return null;
  const { isHost, isScreen } = viewerOf(room, you);
  const remaining = Math.max(0, view.deadline - now);
  const myTap = view.taps.find((tap) => tap.id === you.id);

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.taps}
        isHost={isHost}
        emoji={view.outcome?.result === "win" ? "🎯" : "💥"}
        subtitle={
          view.outcome?.result === "win"
            ? `12 关全过 · 剩 ${view.livesLeft} 条命`
            : `第 ${view.level} 关失守 · 还剩 ${view.livesLeft} 条命`
        }
      />
    );
  }

  return (
    <div className={`party${isScreen ? " screen-mode" : " phone-mode"}`}>
      <PartyBar room={room} conn={state.conn} isScreen={isScreen} isHost={isHost} />

      <main className={`party-main${isScreen ? "" : " party-center"}`}>
        <div className="party-row">
          <span className="party-pill">
            第 {view.level} 关 / 共 {view.totalLevels} 关
          </span>
          <span className={`party-pill${view.phase === "window" ? " accent" : ""}`}>
            {LEVEL_HINT[view.phase] ?? view.phase}
          </span>
          <span className="party-pill warn">容差 {view.thresholdMs}ms</span>
          <span className="party-pill">
            {"♥".repeat(view.livesLeft)}
            {"♡".repeat(Math.max(0, 3 - view.livesLeft))}
          </span>
        </div>

        {isScreen ? (
          <ScreenTap view={view} />
        ) : (
          <PhoneTap view={view} myTapMs={myTap?.ms ?? null} remaining={remaining} />
        )}

        <div className="party-hint" style={{ marginTop: "auto" }}>
          以服务端收到消息的时间为准；抢跑、少按、差太多都会记一次失误，失误 3 次全队失败。
        </div>
      </main>
    </div>
  );
}

function ScreenTap({ view }: { view: SyncTapView }) {
  const scale = Math.max(view.thresholdMs * 2, view.deltaMs ?? 0, 1);
  const taps = view.taps.filter((tap) => tap.ms !== null);

  return (
    <div className="party-card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="party-row" style={{ alignItems: "flex-end", gap: 22 }}>
        <div>
          <div className="party-hint">本关容差</div>
          <div style={{ fontSize: 46, fontWeight: 800, lineHeight: 1.1 }}>
            {view.thresholdMs}
            <span style={{ fontSize: 18, color: "var(--muted)" }}> ms</span>
          </div>
        </div>
        <div className="party-hint">
          {view.phase === "window"
            ? `窗口开放中 · 已按 ${taps.length} / ${view.taps.length}`
            : view.phase === "result"
              ? "结算中"
              : "等待窗口开放"}
        </div>
        <div style={{ marginLeft: "auto", textAlign: "right" }}>
          <div className="party-hint">本关极差</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: "var(--accent)" }}>
            {view.deltaMs === null ? "—" : `${view.deltaMs}ms`}
          </div>
        </div>
      </div>

      <div className="tap-track">
        <div
          className="tap-band"
          style={{ left: 0, width: `${(view.thresholdMs / scale) * 100}%` }}
        />
        {taps.map((tap) => (
          <div
            key={tap.id}
            className="tap-dot"
            style={{ left: `${Math.min(100, ((tap.ms ?? 0) / scale) * 100)}%` }}
          >
            <span className="party-avatar sm">{tap.avatar.text}</span>
            <b>{tap.ms}ms</b>
          </div>
        ))}
        <div className="tap-axis" />
      </div>

      <div className="party-row">
        <span className="party-pill accent">绿区 = 通关</span>
        <span className="party-hint">
          {view.phase === "result" && view.lastError === null
            ? "过关，马上进入下一关"
            : view.phase === "result"
              ? view.lastError === "early"
                ? "有人抢跑，本关重来"
                : view.lastError === "missing"
                  ? "有人没按，本关重来"
                  : "差得太多，本关重来"
              : "全员按下后立即结算"}
        </span>
      </div>
    </div>
  );
}

function PhoneTap({
  view,
  myTapMs,
  remaining,
}: {
  view: SyncTapView;
  myTapMs: number | null;
  remaining: number;
}) {
  const pressed = myTapMs !== null;
  const canPress = view.phase !== "result" && !pressed;

  return (
    <>
      <div className="party-pill" style={{ alignSelf: "center" }}>
        {view.phase === "window"
          ? `按！还剩 ${fmtClock(remaining)}`
          : (LEVEL_HINT[view.phase] ?? "")}
      </div>

      <button
        type="button"
        className={`tap-pad${pressed ? " pressed" : ""}`}
        disabled={!canPress}
        onClick={() => store.gameAction({ type: "tap" })}
      >
        {pressed ? "✓" : "按"}
      </button>

      <div className="party-hint" style={{ textAlign: "center", lineHeight: 1.7 }}>
        {pressed ? "已按下，等队友" : "所有人一起按，差得越少越好"}
        <br />
        已按 {view.taps.filter((tap) => tap.ms !== null).length} / {view.taps.length}
      </div>
    </>
  );
}
