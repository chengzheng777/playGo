import type { Player } from "../../shared/protocol";
import { AvatarBadge } from "./Avatar";

export function PlayerList({
  players,
  youId,
  hostId,
  canKick = false,
  onKick,
}: {
  players: Player[];
  youId: string;
  hostId: string;
  canKick?: boolean;
  onKick?: (playerId: string) => void;
}) {
  const online = players.filter((player) => player.connected && !player.isBot).length;
  const bots = players.filter((player) => player.isBot).length;

  return (
    <section className="panel players-panel">
      <div className="panel-head">
        <h2>玩家</h2>
        <span className="count">
          {online} 人在线{bots > 0 ? ` · ${bots} 台电脑` : ""}
        </span>
      </div>

      <ul className="players">
        {players.map((player) => (
          <li key={player.id} className={`player${player.connected ? "" : " offline"}`}>
            <AvatarBadge avatar={player.avatar} size={32} />
            <span className="pname">
              {player.name}
              {player.id === youId && <span className="me">你</span>}
            </span>
            <span className="tags">
              {player.id === hostId ? (
                <span className="tag tag-host">{player.role === "screen" ? "大屏" : "房主"}</span>
              ) : player.role === "spectator" ? (
                <span className="tag tag-screen">大屏</span>
              ) : null}
              {player.isBot && <span className="tag tag-bot">电脑</span>}
              {player.role === "player" && player.ready && (
                <span className="tag tag-ready">已加入</span>
              )}
              {!player.connected && <span className="tag tag-off">掉线</span>}
              {canKick && player.id !== hostId && onKick && (
                <button
                  type="button"
                  className="btn btn-ghost btn-mini kick-btn"
                  onClick={() => {
                    if (!window.confirm(`把「${player.name}」移出房间？`)) return;
                    onKick(player.id);
                  }}
                >
                  移出
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>

      {bots === 0 && players.filter((player) => !player.isBot).length === 1 && (
        <p className="empty-hint">把二维码给朋友扫，人就来了。</p>
      )}
    </section>
  );
}
