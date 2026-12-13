import { useAppState } from "../../store";
import { DefuseGameView } from "./DefuseView";
import { LockpickGameView } from "./LockpickView";
import { MostLikelyGameView } from "./MostLikelyView";
import { RelayGameView } from "./RelayView";
import { SkiesGameView } from "./SkiesView";
import { SyncTapGameView } from "./SyncTapView";
import { TwoTruthsGameView } from "./TwoTruthsView";
import { UndercoverGameView } from "./UndercoverView";
import { WerewolfGameView } from "./WerewolfView";

/** 聚会游戏统一入口：按 gameId 选视图，共用 party 字段 */
export function PartyGameView() {
  const { party } = useAppState();
  if (!party) return null;

  switch (party.gameId) {
    case "most-likely":
      return <MostLikelyGameView view={party} />;
    case "sync-tap":
      return <SyncTapGameView view={party} />;
    case "undercover":
      return <UndercoverGameView view={party} />;
    case "two-truths":
      return <TwoTruthsGameView view={party} />;
    case "relay":
      return <RelayGameView view={party} />;
    case "defuse":
      return <DefuseGameView view={party} />;
    case "lockpick":
      return <LockpickGameView view={party} />;
    case "werewolf":
      return <WerewolfGameView view={party} />;
    case "skies":
      return <SkiesGameView view={party} />;
    default:
      return null;
  }
}
