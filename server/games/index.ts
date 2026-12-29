import type { PartyGameId } from "../../shared/protocol";
import { DefuseGame } from "./defuse";
import { LockpickGame } from "./lockpick";
import { MostLikelyGame } from "./most-likely";
import type { PartyGame, PartyParticipant } from "./party";
import { RelayGame } from "./relay";
import { SkiesGame } from "./skies";
import { SyncTapGame } from "./sync-tap";
import { TwoTruthsGame } from "./two-truths";
import { UndercoverGame } from "./undercover";
import { WerewolfGame } from "./werewolf";

type PartyGameFactory = (players: PartyParticipant[], now: number) => PartyGame;

/**
 * 聚会游戏的统一入口：hub 只调这里，不关心具体是哪个引擎。
 * 新增游戏时在下面登记一行。
 */
const FACTORIES: Partial<Record<PartyGameId, PartyGameFactory>> = {
  "most-likely": (players, now) => new MostLikelyGame(players, now),
  "sync-tap": (players, now) => new SyncTapGame(players, now),
  undercover: (players, now) => new UndercoverGame(players, now),
  "two-truths": (players, now) => new TwoTruthsGame(players, now),
  relay: (players, now) => new RelayGame(players, now),
  defuse: (players, now) => new DefuseGame(players, now),
  lockpick: (players, now) => new LockpickGame(players, now),
  werewolf: (players, now) => new WerewolfGame(players, now),
  skies: (players, now) => new SkiesGame(players, now),
};

export function isPartyGameId(gameId: string): gameId is PartyGameId {
  return gameId in FACTORIES;
}

export function createPartyGame(
  gameId: string,
  players: PartyParticipant[],
  now: number,
): PartyGame | null {
  const factory = FACTORIES[gameId as PartyGameId];
  return factory ? factory(players, now) : null;
}
