import { useState } from "react";
import type { UndercoverPlayerView, UndercoverView } from "../../../shared/protocol";
import { store, useAppState } from "../../store";
import { fmtClock, PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

const ROLE_LABEL: Record<string, string> = {
  civilian: "平民",
  undercover: "卧底",
};

export function UndercoverGameView({ view }: { view: UndercoverView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  const now = useNow(state.serverOffset);
  const [picked, setPicked] = useState<string | null>(null);

  if (!room || !you) return null;
  const { isHost, isScreen } = viewerOf(room, you);
  const me = view.players.find((player) => player.id === you.id);
  const remaining = Math.max(0, view.deadline - now);
  const alive = view.players.filter((player) => player.alive);
  const speaker = view.players.find((player) => player.id === view.speakerId);
  const voted = view.votedIds.includes(you.id);

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.players}
        isHost={isHost}
        subtitle={`共 ${view.round} 轮 · 卧底 ${view.players.filter((p) => p.role === "undercover").length} 人`}
      >
        <div className="score-list" style={{ marginTop: 14 }}>
          {view.players.map((player) => (
            <div className="score-row" key={player.id}>
              <span className="party-avatar sm">{player.avatar.text}</span>
              <span>{player.name}</span>
              <span style={{ color: "var(--muted)", marginLeft: "auto" }}>
                {ROLE_LABEL[player.role ?? "civilian"]} · {player.word}
              </span>
            </div>
          ))}
        </div>
      </PartyEnded>
    );
  }

  return (
    <div className={`party${isScreen ? " screen-mode" : " phone-mode"}`}>
      <PartyBar room={room} conn={state.conn} isScreen={isScreen} isHost={isHost} />

      <main className={`party-main${isScreen ? "" : " party-center"}`}>
        <div className="party-row">
          <span className="party-pill">第 {view.round} 轮</span>
          <span
            className={`party-pill${view.phase === "vote" || view.phase === "runoff" ? " warn" : " accent"}`}
          >
            {PHASE_LABEL[view.phase] ?? view.phase}
          </span>
          <span className="party-pill">{fmtClock(remaining)}</span>
          <span className="party-pill">
            存活 {alive.length} / {view.players.length}
          </span>
        </div>

        <div className="uc-seats">
          {view.players.map((player) => (
            <div
              key={player.id}
              className={`uc-seat${player.id === view.speakerId ? " speaking" : ""}${player.alive ? "" : " dead"}`}
            >
              <span className="party-avatar">{player.avatar.text}</span>
              <span className="uc-name">{player.name}</span>
              <span className="uc-state">
                {player.alive ? (player.id === view.speakerId ? "描述中" : "在场") : "已出局"}
              </span>
            </div>
          ))}
        </div>

        {view.eliminated && (
          <div className="party-card uc-eliminated">
            <b>{view.eliminated.name}</b> 被投出 · {ROLE_LABEL[view.eliminated.role]} · 词是「
            {view.eliminated.word}」
          </div>
        )}

        {isScreen ? (
          <ScreenArea view={view} speakerName={speaker?.name ?? ""} />
        ) : (
          <PhoneArea
            view={view}
            me={me}
            voted={voted}
            picked={picked}
            setPicked={setPicked}
            isSpeaker={view.speakerId === you.id}
          />
        )}

        <div className="party-hint" style={{ marginTop: "auto" }}>
          描述阶段现场说话，手机只负责轮转；投票同时提交，平票会加投一次。
        </div>
      </main>
    </div>
  );
}

const PHASE_LABEL: Record<string, string> = {
  word: "看词",
  describe: "描述中",
  vote: "投票",
  runoff: "加投",
  tally: "结算",
  ended: "结束",
};

function ScreenArea({ view, speakerName }: { view: UndercoverView; speakerName: string }) {
  if (view.phase === "word") {
    return <div className="party-hint">大家都在看自己的词 · 谁也不知道自己是不是卧底</div>;
  }
  if (view.phase === "describe") {
    return (
      <div className="party-question uc-speaker" style={{ textAlign: "center" }}>
        {speakerName} 正在描述
      </div>
    );
  }
  if (view.phase === "vote" || view.phase === "runoff") {
    return (
      <div className="party-hint" style={{ textAlign: "center" }}>
        已投 {view.votedIds.length} / {view.players.filter((player) => player.alive).length} ·
        同时揭晓，不能跟票
      </div>
    );
  }
  return <TallyList view={view} />;
}

function TallyList({ view }: { view: UndercoverView }) {
  const max = Math.max(1, ...view.tally.map((row) => row.votes));
  return (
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
            <span className="tally-votes">{row.votes}</span>
          </div>
        );
      })}
    </div>
  );
}

function PhoneArea({
  view,
  me,
  voted,
  picked,
  setPicked,
  isSpeaker,
}: {
  view: UndercoverView;
  me: UndercoverPlayerView | undefined;
  voted: boolean;
  picked: string | null;
  setPicked: (value: string | null) => void;
  isSpeaker: boolean;
}) {
  if (!me) return null;

  if (!me.alive) {
    return (
      <div className="party-card" style={{ textAlign: "center" }}>
        <div style={{ fontSize: 40 }}>👻</div>
        <h3 style={{ margin: "8px 0 4px" }}>你已出局</h3>
        <p className="party-hint">
          你的词是「{me.word}」· {ROLE_LABEL[me.role ?? "civilian"]}
          <br />
          继续围观，别提示场上的人
        </p>
      </div>
    );
  }

  if (view.phase === "word" || view.phase === "describe") {
    return (
      <>
        <div className="uc-word">
          <div className="party-hint">你的词 · 不要给别人看</div>
          <div className="uc-word-text">{view.myWord}</div>
          <div className="party-hint">你也不知道自己是不是卧底</div>
        </div>
        {isSpeaker ? (
          <button
            className="btn btn-primary btn-big btn-block"
            onClick={() => store.gameAction({ type: "next" })}
          >
            说完了 · 下一位
          </button>
        ) : (
          <div className="party-hint" style={{ textAlign: "center" }}>
            {view.speakerId
              ? `${view.players.find((player) => player.id === view.speakerId)?.name ?? ""} 正在描述`
              : "等待开始"}
          </div>
        )}
      </>
    );
  }

  if (view.phase === "vote" || view.phase === "runoff") {
    const eligible = view.phase === "runoff" ? (view.runoffIds ?? []) : null;
    const candidates = view.players.filter(
      (player) =>
        player.id !== me.id && player.alive && (!eligible || eligible.includes(player.id)),
    );
    return (
      <>
        <div className="party-hint" style={{ textAlign: "center" }}>
          {view.phase === "runoff" ? "平票加投：只能投平票的人" : "投票 · 同时提交，不能投自己"}
        </div>
        <div className="pick-grid">
          {candidates.map((player) => (
            <button
              key={player.id}
              type="button"
              className={`pick${picked === player.id ? " on" : ""}`}
              disabled={voted}
              onClick={() => setPicked(player.id)}
            >
              <span className="party-avatar">{player.avatar.text}</span>
              <span className="pick-name">{player.name}</span>
            </button>
          ))}
          <button
            type="button"
            className={`pick${picked === "__none__" ? " on" : ""}`}
            disabled={voted}
            onClick={() => setPicked("__none__")}
          >
            <span className="party-avatar">🚫</span>
            <span className="pick-name">弃权</span>
          </button>
        </div>
        <div className="party-vote-bar">
          <button
            className="btn btn-primary"
            disabled={voted || picked === null}
            onClick={() => {
              if (picked === null) return;
              store.gameAction({ type: "vote", targetId: picked === "__none__" ? null : picked });
            }}
          >
            {voted ? "已提交" : "提交投票"}
          </button>
        </div>
      </>
    );
  }

  return <TallyList view={view} />;
}
