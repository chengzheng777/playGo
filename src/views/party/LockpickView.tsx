import { useState } from "react";
import type { LockpickView } from "../../../shared/protocol";
import { store, useAppState } from "../../store";
import { fmtClock, PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

export function LockpickGameView({ view }: { view: LockpickView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  const now = useNow(state.serverOffset);
  const [digits, setDigits] = useState<number[]>([]);

  if (!room || !you) return null;
  const { isHost, isScreen } = viewerOf(room, you);
  const remaining = Math.max(0, view.deadline - now);
  const hasBot = view.players.some((player) => player.isBot);
  const slots = [...digits, ...Array.from({ length: Math.max(0, 4 - digits.length) }, () => null)];

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.players}
        isHost={isHost}
        emoji={view.outcome?.result === "win" ? "🔓" : "🔒"}
        subtitle={`通关 ${view.solvedCount} / ${view.totalStages} 关`}
      />
    );
  }

  return (
    <div className={`party${isScreen ? " screen-mode" : " phone-mode"}`}>
      <PartyBar room={room} conn={state.conn} isScreen={isScreen} isHost={isHost} />

      <main className="party-main">
        <div className="party-row">
          <span className="party-pill">
            第 {view.stageIndex} 关 / 共 {view.totalStages} 关
          </span>
          <span className="party-pill warn">⏱ {fmtClock(remaining)}</span>
          <span className="party-pill">剩余 {view.attemptsLeft} 次</span>
          <span className="party-pill">已通关 {view.solvedCount}</span>
        </div>

        {isScreen ? (
          <ScreenLock view={view} />
        ) : (
          <>
            <div className="party-hint">
              这是你的线索，只有你看得到；说给队友听，一起推出 4 位密码。
            </div>
            {hasBot && (
              <div className="party-hint">电脑会把自己的线索发到公屏聊天，点右侧「聊天」查看。</div>
            )}
            <div className="lock-clues">
              {view.clues.map((clue, index) => (
                <div className="lock-clue" key={index}>
                  <b>{index + 1}</b>
                  <span>{clue}</span>
                </div>
              ))}
            </div>

            <div className="lock-slots">
              {slots.map((digit, index) => (
                <span key={index} className={`lock-slot${digit === null ? " empty" : ""}`}>
                  {digit ?? "_"}
                </span>
              ))}
            </div>

            <div className="lock-keypad">
              {Array.from({ length: 10 }, (_, digit) => (
                <button
                  key={digit}
                  type="button"
                  className="lock-key"
                  onClick={() => setDigits((prev) => (prev.length >= 4 ? prev : [...prev, digit]))}
                >
                  {digit}
                </button>
              ))}
              <button type="button" className="lock-key wide" onClick={() => setDigits([])}>
                清空
              </button>
              <button
                type="button"
                className="lock-key wide"
                onClick={() => setDigits((prev) => prev.slice(0, -1))}
              >
                ⌫
              </button>
            </div>

            {view.lastGuess && (
              <div className={`lock-last${view.lastGuessOk ? " ok" : ""}`}>
                上次：{view.lastGuess.join("")} {view.lastGuessOk ? "✓" : "✗"}
              </div>
            )}

            <div className="party-vote-bar">
              <button
                className="btn btn-primary"
                disabled={digits.length !== 4}
                onClick={() => {
                  store.gameAction({ type: "digits", digits });
                  setDigits([]);
                }}
              >
                提交
              </button>
            </div>
          </>
        )}

        <div className="party-hint" style={{ marginTop: "auto" }}>
          每关 3 次机会，用完这关作废、直接进下一关；12 分钟到点结束。
        </div>
      </main>
    </div>
  );
}

function ScreenLock({ view }: { view: LockpickView }) {
  const guess = view.lastGuess ?? [];
  return (
    <div className="lock-stage">
      <div className="lock-shackle" />
      <div className="lock-body">
        <div className="lock-slots">
          {Array.from({ length: 4 }, (_, index) => (
            <span key={index} className={`lock-slot${guess[index] === undefined ? " empty" : ""}`}>
              {guess[index] ?? "?"}
            </span>
          ))}
        </div>
      </div>
      <div className="party-row" style={{ justifyContent: "center", gap: 24 }}>
        <div className="lock-stat">
          <span className="party-hint">剩余提交</span>
          <b>{view.attemptsLeft}</b>
        </div>
        <div className="lock-stat">
          <span className="party-hint">上次猜测</span>
          <b className={view.lastGuessOk === false ? "bad" : ""}>
            {view.lastGuess ? view.lastGuess.join("") : "—"}
            {view.lastGuessOk === false ? " ✗" : view.lastGuessOk ? " ✓" : ""}
          </b>
        </div>
        <div className="lock-stat">
          <span className="party-hint">已通关</span>
          <b>
            {view.solvedCount} / {view.totalStages}
          </b>
        </div>
      </div>
      <div className="party-hint">每人 2 条线索 · 线索只发给本人，大屏永远不显示</div>
    </div>
  );
}
