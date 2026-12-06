import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import type { Avatar, GameOutcome, Player, Room } from "../../../shared/protocol";
import { store } from "../../store";

const CONN_LABEL: Record<string, string> = {
  idle: "未连接",
  connecting: "连接中",
  open: "已连接",
  reconnecting: "重连中",
  closed: "已断开",
};

/** 跟现有游戏一致：用 serverOffset 校准，本地只负责画 */
export function useNow(serverOffset: number): number {
  const [now, setNow] = useState(() => Date.now() + serverOffset);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() + serverOffset), 200);
    return () => window.clearInterval(timer);
  }, [serverOffset]);
  return now;
}

export function fmtClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function PartyBar({
  room,
  conn,
  isScreen,
  isHost,
}: {
  room: Room;
  conn: string;
  isScreen: boolean;
  isHost: boolean;
}) {
  function confirmBack() {
    if (window.confirm("结束本局，回到大厅？")) store.backToLobby();
  }
  function confirmLeave() {
    if (window.confirm("离开房间？这一局就结束了。")) store.leave();
  }
  return (
    <header className="game-bar">
      <span className="room-pill">房间 {room.code}</span>
      {isScreen && <span className="screen-pill">大屏</span>}
      <span className={`status status-${conn}`}>
        <i />
        {CONN_LABEL[conn] ?? conn}
      </span>
      <div className="game-bar-actions">
        {isHost && (
          <button className="btn btn-ghost btn-mini" onClick={confirmBack}>
            结束
          </button>
        )}
        <button className="btn btn-ghost btn-mini" onClick={confirmLeave}>
          离开
        </button>
      </div>
    </header>
  );
}

export function PartyEnded({
  outcome,
  players,
  isHost,
  emoji = "🏆",
  subtitle,
  children,
}: {
  outcome: GameOutcome | undefined;
  players: { id: string; name: string; avatar: Avatar }[];
  isHost: boolean;
  emoji?: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  const winners = (outcome?.winnerIds ?? [])
    .map((id) => players.find((player) => player.id === id))
    .filter((player): player is { id: string; name: string; avatar: Avatar } => Boolean(player));

  const title =
    outcome?.result === "lose"
      ? "挑战失败"
      : winners.length === 0
        ? "本局结束"
        : winners.length === 1
          ? `${winners[0].name} 获胜`
          : `${winners.map((player) => player.name).join("、")} 共同获胜`;

  return (
    <div className="party party-ended">
      <div className="winner-card">
        <div className="winner-emoji">{outcome?.result === "lose" ? "💥" : emoji}</div>
        <h2>{title}</h2>
        {subtitle && <p className="party-ended-sub">{subtitle}</p>}
        {winners.length > 0 && (
          <div className="party-winner-row">
            {winners.map((player) => (
              <span key={player.id} className="party-winner">
                <span className="party-avatar">{player.avatar.text}</span>
                {player.name}
              </span>
            ))}
          </div>
        )}
        {children}
        {isHost ? (
          <div className="winner-actions">
            <button className="btn btn-primary btn-block" onClick={() => store.startGame()}>
              再来一局
            </button>
            <button className="btn btn-ghost btn-block" onClick={() => store.backToLobby()}>
              返回大厅
            </button>
          </div>
        ) : (
          <p className="wait-host">等房主开下一局</p>
        )}
      </div>
    </div>
  );
}

export function viewerOf(room: Room, you: Player) {
  return {
    isHost: room.hostId === you.id,
    isScreen: you.role !== "player",
  };
}
