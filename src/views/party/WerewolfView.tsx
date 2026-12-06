import { useEffect, useRef, useState } from "react";
import type { WerewolfRole, WerewolfView } from "../../../shared/protocol";
import { deathLine, playWerewolfSequence } from "../../lib/werewolf-voice";
import { store, useAppState } from "../../store";
import { fmtClock, PartyBar, PartyEnded, useNow, viewerOf } from "./common";
import "./party.css";

const ROLE_LABEL: Record<WerewolfRole, string> = {
  wolf: "狼人",
  seer: "预言家",
  witch: "女巫",
  hunter: "猎人",
  guard: "守卫",
  villager: "平民",
};

const PHASE_LABEL: Record<string, string> = {
  night: "夜间",
  dawn: "天亮",
  hunter: "猎人开枪",
  lastWords: "遗言",
  speech: "发言",
  vote: "投票",
  runoff: "平票 PK",
  ended: "结束",
};

const NIGHT_STEPS: { step: string; label: string }[] = [
  { step: "guard", label: "守卫" },
  { step: "wolf", label: "狼人" },
  { step: "witch", label: "女巫" },
  { step: "seer", label: "预言家" },
];

export function WerewolfGameView({ view }: { view: WerewolfView }) {
  const state = useAppState();
  const room = state.room;
  const you = state.you;
  const now = useNow(state.serverOffset);
  const [picked, setPicked] = useState<string | null>(null);
  const [witchMode, setWitchMode] = useState<"poison" | null>(null);

  const remaining = Math.max(0, view.deadline - now);
  const isScreen = you?.role !== "player";

  // 大屏播报：只在阶段切换时触发，失败静默（自动播放限制 / 文件缺失）
  const viewRef = useRef(view);
  viewRef.current = view;
  const announceKey = `${view.phase}:${view.nightStep ?? "-"}:${view.day}:${view.deaths.length}:${view.outcome?.winnerIds.length ?? 0}`;
  useEffect(() => {
    if (!isScreen || !announceKey) return;
    const lines = announcementFor(viewRef.current);
    if (lines.length === 0) return;
    playWerewolfSequence(lines).catch(() => undefined);
  }, [isScreen, announceKey]);

  // 换阶段时清掉上一次的选择，避免把守卫的目标带进投票
  const phaseKey = `${view.phase}:${view.nightStep ?? "-"}`;
  useEffect(() => {
    if (!phaseKey) return;
    setPicked(null);
    setWitchMode(null);
  }, [phaseKey]);

  if (!room || !you) return null;
  const { isHost, isScreen: screen } = viewerOf(room, you);
  const alive = view.players.filter((player) => player.alive);
  const speaker = view.players.find((player) => player.id === view.speakerId);
  const isSpeaker = view.speakerId === you.id;

  if (view.phase === "ended") {
    return (
      <PartyEnded
        outcome={view.outcome}
        players={view.players}
        isHost={isHost}
        emoji={view.outcome?.winnerIds.includes(you.id) ? "🏆" : "🐺"}
        subtitle={`共 ${view.day} 天 · 好人放逐所有狼，或狼人屠边`}
      >
        <div className="score-list" style={{ marginTop: 14 }}>
          {(view.reveal ?? []).map((row) => {
            const player = view.players.find((item) => item.id === row.playerId);
            if (!player) return null;
            return (
              <div className="score-row" key={row.playerId}>
                <span className="ww-num">#{row.number}</span>
                <span className="party-avatar sm">{player.avatar.text}</span>
                <span>{player.name}</span>
                <span style={{ color: "var(--muted)", marginLeft: "auto" }}>
                  {ROLE_LABEL[row.role]}
                </span>
              </div>
            );
          })}
        </div>
      </PartyEnded>
    );
  }

  return (
    <div className={`party${screen ? " screen-mode" : " phone-mode"}`}>
      <PartyBar room={room} conn={state.conn} isScreen={screen} isHost={isHost} />

      <main className={`party-main${screen ? "" : " party-center"}`}>
        <div className="party-row">
          <span className="party-pill">第 {view.day} 天</span>
          <span className={`party-pill${view.phase === "night" ? "" : " accent"}`}>
            {PHASE_LABEL[view.phase] ?? view.phase}
          </span>
          {view.phase === "night" && view.nightStep && (
            <span className="party-pill">
              {NIGHT_STEPS.find((s) => s.step === view.nightStep)?.label}行动
            </span>
          )}
          <span className="party-pill">{fmtClock(remaining)}</span>
          <span className="party-pill">
            存活 {alive.length} / {view.players.length}
          </span>
        </div>

        {screen ? (
          <ScreenBoard
            view={view}
            speakerName={speaker ? `#${speaker.number} ${speaker.name}` : ""}
            remaining={remaining}
          />
        ) : (
          <PhonePanel
            view={view}
            meId={you.id}
            role={view.myRole ?? "villager"}
            picked={picked}
            setPicked={setPicked}
            witchMode={witchMode}
            setWitchMode={setWitchMode}
            isSpeaker={isSpeaker}
            speakerName={speaker ? `#${speaker.number} ${speaker.name}` : ""}
          />
        )}
      </main>
    </div>
  );
}

function ScreenBoard({
  view,
  speakerName,
  remaining,
}: {
  view: WerewolfView;
  speakerName: string;
  remaining: number;
}) {
  return (
    <>
      <div className="ww-players">
        {view.players.map((player) => (
          <div
            key={player.id}
            className={`ww-player${player.alive ? "" : " dead"}${player.id === view.speakerId ? " speaking" : ""}`}
          >
            <span className="ww-num">#{player.number}</span>
            <span className="party-avatar sm">{player.avatar.text}</span>
            <span className="ww-pname">{player.name}</span>
          </div>
        ))}
      </div>

      {view.phase === "night" && (
        <div className="party-card">
          <div className="party-row" style={{ gap: 8 }}>
            {NIGHT_STEPS.map((item) => (
              <span
                key={item.step}
                className={`party-pill${view.nightStep === item.step ? " accent" : ""}`}
                style={{ opacity: view.nightStep === item.step ? 1 : 0.5 }}
              >
                {item.label}
              </span>
            ))}
          </div>
          <div className="party-hint" style={{ marginTop: 8 }}>
            请非当前角色闭眼；夜间动作只在本人手机上操作。
          </div>
        </div>
      )}

      {view.phase === "dawn" && <DeathList view={view} />}

      {(view.phase === "lastWords" || view.phase === "speech") && (
        <div className="party-card center" style={{ padding: 22 }}>
          <div className="tiny">{view.phase === "speech" ? "当前发言" : "遗言"}</div>
          <div style={{ fontSize: 30, fontWeight: 800 }}>{speakerName || "—"}</div>
          <div className="tiny" style={{ marginTop: 4 }}>
            {fmtClock(remaining)} · 说完了会自动切下一位
          </div>
        </div>
      )}

      {view.phase === "hunter" && (
        <div className="party-card center" style={{ padding: 22 }}>
          <div style={{ fontSize: 22, fontWeight: 800 }}>猎人开枪</div>
          <div className="party-hint">等待猎人选择目标…</div>
        </div>
      )}

      {(view.phase === "vote" || view.phase === "runoff") && <TallyBoard view={view} />}
    </>
  );
}

function DeathList({ view }: { view: WerewolfView }) {
  if (view.deaths.length === 0) {
    return (
      <div className="party-card center" style={{ padding: 20 }}>
        平安夜，昨晚无人出局
      </div>
    );
  }
  return (
    <div className="party-card">
      <div className="tiny" style={{ marginBottom: 8 }}>
        昨晚出局
      </div>
      <div className="party-row" style={{ gap: 10 }}>
        {view.deaths.map((death) => (
          <span key={death.playerId} className="party-pill danger">
            #{death.number} {death.name}
          </span>
        ))}
      </div>
    </div>
  );
}

function TallyBoard({ view }: { view: WerewolfView }) {
  const max = Math.max(1, ...view.tally.map((row) => row.votes));
  return (
    <div className="party-card">
      <div className="tiny" style={{ marginBottom: 8 }}>
        {view.phase === "runoff"
          ? "平票 PK：只能投平票的人"
          : `已投 ${view.votedIds.length} / ${view.players.filter((p) => p.alive).length}`}
      </div>
      <div className="tally">
        {view.tally.map((row) => {
          const player = view.players.find((item) => item.id === row.playerId);
          if (!player) return null;
          return (
            <div className="tally-row" key={row.playerId}>
              <span className="ww-num">#{player.number}</span>
              <span className="tally-name">{player.name}</span>
              <span className="tally-bar">
                <i style={{ width: `${(row.votes / max) * 100}%` }} />
              </span>
              <span className="tally-votes">{row.votes}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PhonePanel({
  view,
  meId,
  role,
  picked,
  setPicked,
  witchMode,
  setWitchMode,
  isSpeaker,
  speakerName,
}: {
  view: WerewolfView;
  meId: string;
  role: WerewolfRole;
  picked: string | null;
  setPicked: (value: string | null) => void;
  witchMode: "poison" | null;
  setWitchMode: (value: "poison" | null) => void;
  isSpeaker: boolean;
  speakerName: string;
}) {
  const me = view.players.find((player) => player.id === meId);
  const alive = view.players.filter((player) => player.alive && player.id !== meId);

  if (!me?.alive && view.phase !== "hunter") {
    return (
      <div className="party-card center" style={{ padding: 20 }}>
        <div style={{ fontSize: 34 }}>👻</div>
        <b>你已出局</b>
        <div className="party-hint">继续听发言，别给场上的人提示。</div>
      </div>
    );
  }

  return (
    <>
      <div className="party-card" style={{ width: "100%" }}>
        <div className="party-row">
          <span className="ww-num">#{me?.number}</span>
          <b style={{ fontSize: 15 }}>{ROLE_LABEL[role]}</b>
          <span className={`party-pill${role === "wolf" ? " danger" : " accent"}`}>
            {role === "wolf" ? "狼人阵营" : "好人阵营"}
          </span>
        </div>
        {view.teammates && view.teammates.length > 0 && (
          <div className="party-hint" style={{ marginTop: 6 }}>
            队友：{view.teammates.map((mate) => `#${mate.number} ${mate.name}`).join("、")}
          </div>
        )}
        {role === "witch" && view.witch && (
          <div className="party-hint" style={{ marginTop: 6 }}>
            解药 {view.witch.save} · 毒药 {view.witch.poison}
          </div>
        )}
        {role === "seer" && view.seerResult && (
          <div className="party-hint" style={{ marginTop: 6 }}>
            上次查验 #{view.seerResult.targetId.slice(0, 4)}：
            {view.seerResult.isWolf ? "狼人" : "好人"}
          </div>
        )}
      </div>

      {view.phase === "night" && (
        <NightAction
          view={view}
          role={role}
          alive={alive}
          picked={picked}
          setPicked={setPicked}
          witchMode={witchMode}
          setWitchMode={setWitchMode}
        />
      )}

      {view.phase === "dawn" && <div className="party-hint">天亮了，等待公布死讯…</div>}

      {view.phase === "hunter" && role === "hunter" && (
        <>
          <div className="party-hint">你是猎人，可以选择开枪带走一个人。你已出局。</div>
          <TargetGrid players={alive} picked={picked} onPick={setPicked} />
          <div className="party-vote-bar">
            <button
              className="btn btn-primary"
              disabled={picked === null}
              onClick={() => picked && store.gameAction({ type: "hunter", targetId: picked })}
            >
              开枪
            </button>
            <button
              className="btn"
              onClick={() => store.gameAction({ type: "hunter", targetId: null })}
            >
              不开枪
            </button>
          </div>
        </>
      )}

      {(view.phase === "lastWords" || view.phase === "speech") && (
        <>
          <div className="party-hint" style={{ textAlign: "center" }}>
            {isSpeaker ? "轮到你了，现场发言，说完点下面" : `等待 ${speakerName} 发言`}
          </div>
          {isSpeaker && (
            <button
              className="btn primary btn-big btn-block"
              onClick={() => store.gameAction({ type: "next" })}
            >
              说完了 · 下一位
            </button>
          )}
        </>
      )}

      {(view.phase === "vote" || view.phase === "runoff") && (
        <>
          <div className="party-hint" style={{ textAlign: "center" }}>
            {view.phase === "runoff" ? "平票 PK：只能投平票的人" : "投票 · 不能投自己 · 可以弃权"}
          </div>
          <TargetGrid
            players={view.players.filter(
              (player) =>
                player.alive &&
                player.id !== meId &&
                (view.phase !== "runoff" || (view.runoffIds ?? []).includes(player.id)),
            )}
            picked={picked}
            onPick={setPicked}
          />
          <div className="party-vote-bar">
            <button
              className="btn btn-primary"
              disabled={picked === null || view.votedIds.includes(meId)}
              onClick={() => {
                if (picked === null) return;
                store.gameAction({ type: "vote", targetId: picked === "__none__" ? null : picked });
              }}
            >
              {view.votedIds.includes(meId) ? "已提交" : "提交投票"}
            </button>
            <button
              className="btn"
              disabled={view.votedIds.includes(meId)}
              onClick={() => store.gameAction({ type: "vote", targetId: null })}
            >
              弃权
            </button>
          </div>
        </>
      )}
    </>
  );
}

function NightAction({
  view,
  role,
  alive,
  picked,
  setPicked,
  witchMode,
  setWitchMode,
}: {
  view: WerewolfView;
  role: WerewolfRole;
  alive: WerewolfView["players"];
  picked: string | null;
  setPicked: (value: string | null) => void;
  witchMode: "poison" | null;
  setWitchMode: (value: "poison" | null) => void;
}) {
  const step = view.nightStep;
  if (role === "guard" && step === "guard") {
    const candidates = alive.filter((player) => player.id !== view.guardHistory?.lastTargetId);
    return (
      <>
        <div className="party-hint">选择今晚守护的人（不能连续守同一个）</div>
        <TargetGrid players={candidates} picked={picked} onPick={setPicked} />
        <div className="party-vote-bar">
          <button
            className="btn btn-primary"
            disabled={picked === null}
            onClick={() => picked && store.gameAction({ type: "guard", targetId: picked })}
          >
            守护
          </button>
          <button
            className="btn"
            onClick={() => store.gameAction({ type: "guard", targetId: null })}
          >
            空守
          </button>
        </div>
      </>
    );
  }

  if (role === "wolf" && step === "wolf") {
    return (
      <>
        <div className="party-hint">选择今晚要击杀的目标（可以和队友商量）</div>
        <TargetGrid players={alive} picked={picked} onPick={setPicked} />
        <div className="party-vote-bar">
          <button
            className="btn btn-primary"
            disabled={picked === null}
            onClick={() => picked && store.gameAction({ type: "wolf-kill", targetId: picked })}
          >
            刀他
          </button>
          <button
            className="btn"
            onClick={() => store.gameAction({ type: "wolf-kill", targetId: null })}
          >
            空刀
          </button>
        </div>
      </>
    );
  }

  if (role === "witch" && step === "witch") {
    const victim = view.witch?.victimId;
    return (
      <>
        <div className="party-hint">
          {victim
            ? `今晚被刀的是 ${view.players.find((player) => player.id === victim)?.name ?? "某人"}`
            : "今晚没有人被刀"}
        </div>
        {witchMode === "poison" ? (
          <>
            <div className="party-hint">选择要毒的人</div>
            <TargetGrid players={alive} picked={picked} onPick={setPicked} />
            <div className="party-vote-bar">
              <button
                className="btn btn-primary"
                disabled={picked === null}
                onClick={() =>
                  picked && store.gameAction({ type: "witch", action: "poison", targetId: picked })
                }
              >
                毒他
              </button>
              <button className="btn" onClick={() => setWitchMode(null)}>
                返回
              </button>
            </div>
          </>
        ) : (
          <div className="party-vote-bar">
            <button
              className="btn btn-primary"
              disabled={!victim}
              onClick={() => store.gameAction({ type: "witch", action: "save" })}
            >
              救他
            </button>
            <button className="btn" onClick={() => setWitchMode("poison")}>
              毒人
            </button>
            <button
              className="btn"
              onClick={() => store.gameAction({ type: "witch", action: "none" })}
            >
              不用药
            </button>
          </div>
        )}
      </>
    );
  }

  if (role === "seer" && step === "seer") {
    return (
      <>
        <div className="party-hint">选择要查验的人</div>
        <TargetGrid players={alive} picked={picked} onPick={setPicked} />
        <div className="party-vote-bar">
          <button
            className="btn btn-primary"
            disabled={picked === null}
            onClick={() => picked && store.gameAction({ type: "seer", targetId: picked })}
          >
            查验
          </button>
        </div>
      </>
    );
  }

  return <div className="party-hint">闭眼等待，轮到你时会自动出现操作。</div>;
}

function TargetGrid({
  players,
  picked,
  onPick,
}: {
  players: WerewolfView["players"];
  picked: string | null;
  onPick: (value: string | null) => void;
}) {
  return (
    <div className="pick-grid">
      {players.map((player) => (
        <button
          key={player.id}
          type="button"
          className={`pick${picked === player.id ? " on" : ""}`}
          onClick={() => onPick(player.id)}
        >
          <span className="ww-num">#{player.number}</span>
          <span className="party-avatar">{player.avatar.text}</span>
          <span className="pick-name">{player.name}</span>
        </button>
      ))}
    </div>
  );
}

/** 大屏播报：返回要连播的台词 id */
function announcementFor(view: WerewolfView): string[] {
  if (view.phase === "night" && view.nightStep) {
    const map: Record<string, string> = {
      guard: "guard-wake",
      wolf: "wolf-wake",
      witch: "witch-wake",
      seer: "seer-wake",
    };
    return [map[view.nightStep]];
  }
  if (view.phase === "dawn") {
    if (view.deaths.length === 0) return ["dawn", "dawn-peace"];
    const lines = ["dawn"];
    for (const death of view.deaths) lines.push(...deathLine(death.number));
    return lines;
  }
  if (view.phase === "vote") return ["vote-start"];
  if (view.phase === "hunter") return ["hunter-shot"];
  if (view.phase === "ended") {
    if (!view.outcome) return [];
    const wolves = new Set(
      (view.reveal ?? []).filter((row) => row.role === "wolf").map((row) => row.playerId),
    );
    const wolfWin = view.outcome.winnerIds.some((id) => wolves.has(id));
    return wolfWin ? ["end-wolf", "end-reveal"] : ["end-good", "end-reveal"];
  }
  return [];
}
