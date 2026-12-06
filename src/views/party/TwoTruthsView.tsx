import { useState } from "react";
import type { TwoTruthsView } from "../../../shared/protocol";
import { store, useAppState } from "../../store";
import { fmtClock, PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

const LETTERS = ["A", "B", "C"];
const MAX_LINE = 40;

export function TwoTruthsGameView({ view }: { view: TwoTruthsView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  const now = useNow(state.serverOffset);
  const [draft, setDraft] = useState<[string, string, string]>(["", "", ""]);
  const [picked, setPicked] = useState<number | null>(null);

  if (!room || !you) return null;
  const { isHost, isScreen } = viewerOf(room, you);
  const remaining = Math.max(0, view.deadline - now);
  const mySubmitted = view.submittedIds.includes(you.id);
  const isSubject = view.subjectId === you.id;
  const voted = view.votedIds.includes(you.id);
  const subject = view.players.find((player) => player.id === view.subjectId);

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.players}
        isHost={isHost}
        subtitle={`共 ${view.roundIndex} 位主角 · 猜对 +1，骗到一人 +1`}
      >
        <div className="score-list" style={{ marginTop: 14 }}>
          {view.scores.map((row) => {
            const player = view.players.find((item) => item.id === row.playerId);
            if (!player) return null;
            return (
              <div className="score-row" key={row.playerId}>
                <span className="party-avatar sm">{player.avatar.text}</span>
                <span>{player.name}</span>
                <b>{row.score}</b>
              </div>
            );
          })}
        </div>
      </PartyEnded>
    );
  }

  return (
    <div className={`party${isScreen ? " screen-mode" : " phone-mode"}`}>
      <PartyBar room={room} conn={state.conn} isScreen={isScreen} isHost={isHost} />

      <main className="party-main">
        <div className="party-row">
          <span className="party-pill">
            第 {view.roundIndex} 位 / 共 {view.players.length} 位
          </span>
          <span className={`party-pill${view.phase === "vote" ? " warn" : " accent"}`}>
            {view.phase === "write" ? "写作" : view.phase === "vote" ? "投票中" : "揭晓"}
          </span>
          <span className="party-pill">{fmtClock(remaining)}</span>
          {view.phase === "vote" && (
            <span className="party-pill">
              已投 {view.votedIds.length} / {view.players.length - 1}
            </span>
          )}
        </div>

        {view.phase === "write" ? (
          <WriteArea
            draft={draft}
            setDraft={setDraft}
            submitted={mySubmitted}
            canWrite={!isScreen && !mySubmitted}
          />
        ) : (
          <>
            <div className="party-row" style={{ gap: 10 }}>
              <span className="party-avatar">{subject?.avatar.text}</span>
              <div className="party-question" style={{ fontSize: 22 }}>
                {subject?.name} 的两真一假
              </div>
            </div>

            <div className="tt-lines">
              {(view.lines ?? ["", "", ""]).map((line, index) => {
                const isLie = view.reveal?.lieIndex === index;
                const isPicked = picked === index;
                const votes = view.reveal?.votes[index] ?? 0;
                const className = [
                  "tt-option",
                  isPicked ? "picked" : "",
                  isLie ? "lie" : "",
                  view.reveal ? "revealed" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                if (isScreen) {
                  return (
                    <div key={index} className={className}>
                      <span className="tt-letter">{LETTERS[index]}</span>
                      <span className="tt-text">{line}</span>
                      {view.reveal && <span className="tt-votes">{votes} 票</span>}
                      {isLie && <span className="tt-badge">假</span>}
                    </div>
                  );
                }
                return (
                  <button
                    key={index}
                    type="button"
                    className={className}
                    disabled={isSubject || voted}
                    onClick={() => setPicked(index)}
                  >
                    <span className="tt-letter">{LETTERS[index]}</span>
                    <span className="tt-text">{line}</span>
                    {isLie && <span className="tt-badge">假</span>}
                  </button>
                );
              })}
            </div>

            {view.reveal && (
              <div className="party-card" style={{ textAlign: "center" }}>
                <b>{subject?.name}</b> 的假话是 {LETTERS[view.reveal.lieIndex]} · 骗到{" "}
                {view.reveal.subjectPoints} 人 · 猜对 {view.reveal.correctIds.length} 人
              </div>
            )}

            {!isScreen && !view.reveal && (
              <div className="party-vote-bar">
                <button
                  className="btn btn-primary"
                  disabled={isSubject || voted || picked === null}
                  onClick={() => {
                    if (picked === null) return;
                    store.gameAction({ type: "vote", index: picked });
                  }}
                >
                  {isSubject ? "等别人猜" : voted ? "已提交" : "提交"}
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function WriteArea({
  draft,
  setDraft,
  submitted,
  canWrite,
}: {
  draft: [string, string, string];
  setDraft: (value: [string, string, string]) => void;
  submitted: boolean;
  canWrite: boolean;
}) {
  const filled = draft.filter((line) => line.trim().length >= 5).length;

  return (
    <div className="col" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="party-hint">写两句真话、一句假话；三句都可以是「我……」，越像真的越好。</div>
      {draft.map((line, index) => (
        <div className="tt-input" key={index}>
          <span className="tt-letter">{LETTERS[index]}</span>
          <textarea
            className="input tt-textarea"
            rows={2}
            maxLength={MAX_LINE}
            placeholder={`第 ${index + 1} 句`}
            value={line}
            disabled={!canWrite}
            onChange={(event) => {
              const next = [...draft] as [string, string, string];
              next[index] = event.target.value;
              setDraft(next);
            }}
          />
          <span className="tt-count">
            {line.trim().length}/{MAX_LINE}
          </span>
        </div>
      ))}
      <div className="party-vote-bar">
        <button
          className="btn btn-primary"
          disabled={!canWrite || filled < 3}
          onClick={() => store.gameAction({ type: "write", lines: draft })}
        >
          {submitted ? "已提交" : "写好了"}
        </button>
      </div>
    </div>
  );
}
