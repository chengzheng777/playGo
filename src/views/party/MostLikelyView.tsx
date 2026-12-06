import { useState } from "react";
import type { MostLikelyView, PartyPlayerView } from "../../../shared/protocol";
import { store, useAppState } from "../../store";
import { fmtClock, PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

export function MostLikelyGameView({ view }: { view: MostLikelyView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  const now = useNow(state.serverOffset);
  const [picked, setPicked] = useState<string | null>(null);

  if (!room || !you) return null;
  const { isHost, isScreen } = viewerOf(room, you);
  const remaining = Math.max(0, view.deadline - now);
  const voted = view.votedIds.includes(you.id);
  const revealed = view.phase === "reveal" || view.phase === "ended";

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.players}
        isHost={isHost}
        subtitle={`共 ${view.totalRounds} 题 · 得票最多的人加分`}
      >
        <div className="score-list" style={{ marginTop: 14 }}>
          {view.scores.map((row, index) => {
            const player = view.players.find((item) => item.id === row.playerId);
            if (!player) return null;
            return (
              <div className="score-row" key={row.playerId}>
                <span style={{ width: 18, color: "var(--muted)" }}>{index + 1}</span>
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
            第 {view.roundIndex} 题 / 共 {view.totalRounds} 题
          </span>
          <span className={`party-pill${view.phase === "reveal" ? " accent" : " warn"}`}>
            {view.phase === "question" ? "读题" : view.phase === "vote" ? "投票中" : "揭晓"}
          </span>
          <span className="party-pill">{fmtClock(remaining)}</span>
        </div>

        <div className="party-question">{view.question}</div>

        {view.phase === "vote" && (
          <div className="party-hint">
            {isScreen
              ? `已投 ${view.votedIds.length} / ${view.players.length} · 同时揭晓，不会跟票`
              : voted
                ? "已提交，等其他人投完"
                : "匿名投票 · 不能投自己 · 可以弃权"}
          </div>
        )}

        {isScreen || revealed ? (
          <ScreenBoard view={view} revealed={revealed} />
        ) : (
          <PhoneVote
            view={view}
            youId={you.id}
            picked={picked}
            setPicked={setPicked}
            voted={voted}
          />
        )}

        <div className="party-hint" style={{ marginTop: "auto" }}>
          得票最多的人 +1 分；并列都加。8 题后并列第一会加赛。
        </div>
      </main>
    </div>
  );
}

function ScreenBoard({ view, revealed }: { view: MostLikelyView; revealed: boolean }) {
  const max = Math.max(1, ...view.tally.map((row) => row.votes));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {revealed ? (
        <div className="tally">
          {view.tally.map((row) => {
            const player = view.players.find((item) => item.id === row.playerId);
            if (!player) return null;
            return (
              <div className="tally-row" key={row.playerId}>
                <span className="party-avatar sm">{player.avatar.text}</span>
                <span className="tally-name">{player.name}</span>
                <span className="tally-bar">
                  <i style={{ width: `${(row.votes / max) * 100}%` }} />
                </span>
                <span
                  className="tally-votes"
                  style={{ color: row.votes === max ? "var(--accent)" : undefined }}
                >
                  {row.votes}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="party-hint">投票中：{view.votedIds.length} 人已投</div>
      )}

      <div className="party-card">
        <div className="party-hint" style={{ marginBottom: 8 }}>
          总分
        </div>
        <div className="score-list">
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
      </div>
    </div>
  );
}

function PhoneVote({
  view,
  youId,
  picked,
  setPicked,
  voted,
}: {
  view: MostLikelyView;
  youId: string;
  picked: string | null;
  setPicked: (value: string | null) => void;
  voted: boolean;
}) {
  const canVote = view.phase === "vote" && !voted;
  const candidates: PartyPlayerView[] = view.players.filter((player) => player.id !== youId);

  return (
    <>
      <div className="pick-grid">
        {candidates.map((player) => (
          <button
            key={player.id}
            type="button"
            className={`pick${picked === player.id ? " on" : ""}`}
            disabled={!canVote}
            onClick={() => setPicked(player.id)}
          >
            <span className="party-avatar">{player.avatar.text}</span>
            <span className="pick-name">{player.name}</span>
          </button>
        ))}
        <button
          type="button"
          className={`pick${picked === "__none__" ? " on" : ""}`}
          disabled={!canVote}
          onClick={() => setPicked("__none__")}
        >
          <span className="party-avatar">🚫</span>
          <span className="pick-name">弃权</span>
        </button>
      </div>

      <div className="party-vote-bar">
        <button
          className="btn btn-primary"
          disabled={!canVote || picked === null}
          onClick={() => {
            if (!canVote || picked === null) return;
            store.gameAction({
              type: "vote",
              targetId: picked === "__none__" ? null : picked,
            });
          }}
        >
          {voted ? "已提交" : "确认投票"}
        </button>
      </div>
    </>
  );
}
