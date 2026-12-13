import type {
  Avatar,
  GameOutcome,
  PartyGameAction,
  PartyGameId,
  PartyGameView,
  PartyPlayerView,
} from "../../shared/protocol";

/** 开局时确定下来的参赛者（离线玩家不参赛，见 005 的约定） */
export interface PartyParticipant {
  id: string;
  name: string;
  avatar: Avatar;
  connected: boolean;
  isBot?: boolean;
}

/**
 * 新一批聚会游戏的统一接口。
 * hub 只认这 5 个方法，不再为每个游戏加一个字段。
 */
export interface PartyGame {
  readonly gameId: PartyGameId;
  readonly phase: string;
  readonly outcome?: GameOutcome;
  viewFor(playerId: string): PartyGameView;
  action(playerId: string, action: PartyGameAction, now: number): boolean;
  tick(now: number): boolean;
  setConnected(playerId: string, connected: boolean): boolean;
}

export function toPartyPlayerView(player: PartyParticipant): PartyPlayerView {
  return {
    id: player.id,
    name: player.name,
    avatar: { ...player.avatar },
    connected: player.connected,
    isBot: player.isBot,
  };
}

export function shuffle<T>(items: readonly T[]): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function pickOne<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/** 总分并列时用来决出 winnerIds */
export function topIds(scores: Map<string, number>): string[] {
  let best = 0;
  for (const value of scores.values()) best = Math.max(best, value);
  if (best <= 0) return [];
  return [...scores.entries()].filter(([, value]) => value === best).map(([id]) => id);
}

export function buildOutcome(scores: Map<string, number>): GameOutcome {
  const winnerIds = topIds(scores);
  if (winnerIds.length === 0) return { result: "draw", winnerIds: [] };
  return { result: winnerIds.length === 1 ? "win" : "draw", winnerIds };
}
