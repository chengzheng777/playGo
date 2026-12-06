import { useState } from "react";
import type {
  ButtonColor,
  DefuseCodeDetail,
  DefuseModuleView,
  DefuseSequenceDetail,
  DefuseView,
  DefuseWireDetail,
  WireColor,
} from "../../../shared/protocol";
import { store, useAppState } from "../../store";
import { fmtClock, PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

const WIRE_HEX: Record<WireColor, string> = {
  red: "#ef4444",
  blue: "#3b82f6",
  yellow: "#f59e0b",
  white: "#e5edf5",
  black: "#1f2937",
};

const BUTTON_HEX: Record<ButtonColor, string> = {
  red: "#ef4444",
  blue: "#3b82f6",
  yellow: "#f59e0b",
  green: "#22c55e",
  white: "#e5edf5",
};

const TYPE_LABEL: Record<string, string> = {
  wire: "剪线",
  sequence: "顺序按键",
  code: "密码锁",
};

export function DefuseGameView({ view }: { view: DefuseView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  const now = useNow(state.serverOffset);

  if (!room || !you) return null;
  const { isHost, isScreen } = viewerOf(room, you);
  const remaining = Math.max(0, view.deadline - now);
  const holder = view.players.find((player) => player.id === view.holderId);
  const holderName = holder?.name ?? "持弹者";

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.players}
        isHost={isHost}
        emoji={view.outcome?.result === "win" ? "🎉" : "💥"}
        subtitle={
          view.outcome?.result === "win"
            ? `拆弹成功 · 还剩 ${fmtClock(remaining)}`
            : `已解 ${view.solvedCount} / 4 个模块 · 失误 ${view.strikes} 次`
        }
      />
    );
  }

  return (
    <div className={`party${isScreen ? " screen-mode" : " phone-mode"}`}>
      <PartyBar room={room} conn={state.conn} isScreen={isScreen} isHost={isHost} />

      <main className="party-main">
        <div className="party-row">
          <span className="party-pill warn">⏱ {fmtClock(remaining)}</span>
          <span className="party-pill danger">
            失误 {view.strikes} / {view.strikesAllowed}
          </span>
          <span className="party-pill">已解 {view.solvedCount} / 4</span>
          <span className="party-pill">持弹者 {holderName}</span>
        </div>

        {view.lastEvent && <div className="party-hint">{view.lastEvent.text}</div>}

        {isScreen ? (
          <Manual />
        ) : view.role === "holder" ? (
          <HolderBoard view={view} />
        ) : (
          <CrewBoard view={view} />
        )}
      </main>
    </div>
  );
}

function CrewBoard({ view }: { view: DefuseView }) {
  return (
    <div className="party-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontSize: 20, fontWeight: 800 }}>看大屏手册，口头指挥</div>
      <div className="party-hint">你不能操作，只能喊。持弹者看不到规则。</div>
      <div className="defuse-progress">
        {view.modules.map((module) => (
          <div key={module.id} className={`defuse-chip${module.solved ? " done" : ""}`}>
            {module.solved ? "✓" : "●"} {TYPE_LABEL[module.type]}
          </div>
        ))}
      </div>
      <div className="party-hint" style={{ marginTop: "auto" }}>
        失误 {view.strikes} / {view.strikesAllowed} · 倒计时不暂停
      </div>
    </div>
  );
}

function HolderBoard({ view }: { view: DefuseView }) {
  return (
    <div className="defuse-grid">
      {view.modules.map((module) => (
        <div key={module.id} className={`defuse-module${module.solved ? " done" : ""}`}>
          <div className="defuse-module-head">
            <span>{TYPE_LABEL[module.type]}</span>
            {module.solved ? <span className="party-pill accent">✓ 完成</span> : null}
          </div>
          {!module.solved && <ModuleControl module={module} />}
        </div>
      ))}
    </div>
  );
}

function ModuleControl({ module }: { module: DefuseModuleView }) {
  if (module.type === "wire" && module.detail)
    return <WireControl detail={module.detail as DefuseWireDetail} />;
  if (module.type === "sequence" && module.detail)
    return <SequenceControl detail={module.detail as DefuseSequenceDetail} />;
  if (module.type === "code" && module.detail)
    return <CodeControl detail={module.detail as DefuseCodeDetail} />;
  return null;
}

function WireControl({ detail }: { detail: DefuseWireDetail }) {
  return (
    <div className="defuse-wires">
      {detail.wires.map((color, index) => (
        <button
          key={`${color}-${index}`}
          type="button"
          className="defuse-wire"
          style={{ background: WIRE_HEX[color] }}
          onClick={() => store.gameAction({ type: "cut", wireIndex: index })}
          aria-label={`第 ${index + 1} 根线`}
        />
      ))}
    </div>
  );
}

function SequenceControl({ detail }: { detail: DefuseSequenceDetail }) {
  return (
    <>
      <div className="party-row">
        <span className="party-hint">指示灯</span>
        <span className="defuse-light" style={{ background: BUTTON_HEX[detail.light] }} />
      </div>
      <div className="defuse-buttons">
        {detail.buttons.map((color, index) => (
          <button
            key={`${color}-${index}`}
            type="button"
            className="defuse-button"
            style={{ background: BUTTON_HEX[color] }}
            onClick={() => store.gameAction({ type: "press", buttonIndex: index })}
            aria-label={`按 ${color}`}
          />
        ))}
      </div>
    </>
  );
}

function CodeControl({ detail }: { detail: DefuseCodeDetail }) {
  const [digits, setDigits] = useState<number[]>([]);
  const entered = detail.entered ?? [];
  const shown = [...entered, ...digits].slice(0, 4);

  return (
    <>
      <div className="party-hint">输入码 {detail.digits.join(" ")}</div>
      <div className="defuse-slots">
        {shown.map((digit, index) => (
          <span key={index} className="defuse-slot">
            {digit}
          </span>
        ))}
        {Array.from({ length: Math.max(0, 4 - shown.length) }, (_, index) => (
          <span key={`empty-${index}`} className="defuse-slot empty">
            ?
          </span>
        ))}
      </div>
      <div className="defuse-keypad">
        {Array.from({ length: 10 }, (_, digit) => (
          <button
            key={digit}
            type="button"
            className="defuse-key"
            disabled={digits.length >= 4}
            onClick={() => {
              const next = [...digits, digit];
              setDigits(next);
              if (next.length >= 4) {
                for (const value of next) store.gameAction({ type: "dial", value });
                setDigits([]);
              }
            }}
          >
            {digit}
          </button>
        ))}
      </div>
    </>
  );
}

/** 大屏手册：公开规则，持弹者不许看 */
function Manual() {
  return (
    <div className="manual">
      <div className="manual-tabs">
        <span className="party-pill accent">剪线</span>
        <span className="party-pill">顺序按键</span>
        <span className="party-pill">密码锁</span>
        <span className="party-hint" style={{ marginLeft: "auto" }}>
          规则从下往左数 1 2 3…
        </span>
      </div>

      <div className="manual-block">
        <h3>剪线</h3>
        <table className="manual-table">
          <tbody>
            <tr>
              <td>3 根</td>
              <td>有红线</td>
              <td>最右一根红线</td>
            </tr>
            <tr>
              <td>3 根</td>
              <td>没有红线</td>
              <td>第 2 根</td>
            </tr>
            <tr>
              <td>4 根</td>
              <td>恰好 1 根红线</td>
              <td>第 1 根</td>
            </tr>
            <tr>
              <td>4 根</td>
              <td>2 根及以上红线</td>
              <td>最右一根红线</td>
            </tr>
            <tr>
              <td>5 根</td>
              <td>最右是黑线</td>
              <td>第 4 根</td>
            </tr>
            <tr>
              <td>5 根</td>
              <td>恰好 1 根红线</td>
              <td>第 1 根</td>
            </tr>
            <tr>
              <td>6 根</td>
              <td>没有黄线</td>
              <td>第 3 根</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="manual-block">
        <h3>顺序按键</h3>
        <p>有和指示灯同色的按钮：先按它，其余按「红 → 蓝 → 黄 → 绿 → 白」。</p>
        <p>没有同色按钮：按「绿 → 黄 → 蓝 → 红 → 白」的顺序按。</p>
      </div>

      <div className="manual-block">
        <h3>密码锁</h3>
        <p>每一位加 3，超过 9 就减 10；如果原码该位是偶数，改成减 1（0 减 1 记 9）。</p>
        <p className="party-hint">例：1234 → 4 1 6 3</p>
      </div>
    </div>
  );
}
