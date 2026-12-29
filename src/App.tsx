import { GameChat } from "./components/GameChat";
import { PhoneCameraStation } from "./components/PhoneCameraStation";
import { PhoneCameraViewer } from "./components/PhoneCameraViewer";
import { Toast } from "./components/Toast";
import { store, useAppState } from "./store";
import { ColorGameView } from "./views/ColorView";
import { DrawGameView } from "./views/DrawView";
import { GameView } from "./views/GameView";
import { HomeView } from "./views/HomeView";
import { JoinRoomView } from "./views/JoinRoomView";
import { LobbyView } from "./views/LobbyView";
import { OnboardingView } from "./views/OnboardingView";
import { PartyGameView } from "./views/party/PartyGameView";
import { ScreenLobbyView, ScreenWaitView } from "./views/ScreenView";
import { UnoGameView } from "./views/UnoView";

export function App() {
  const state = useAppState();
  if (location.pathname.startsWith("/c/")) {
    const cameraCode = location.pathname.slice(3).replace(/\/$/, "").toUpperCase();
    return <PhoneCameraStation code={cameraCode} />;
  }

  const inGame = Boolean(state.game || state.uno || state.color || state.draw || state.party);
  const isScreen = state.view === "screen";

  return (
    <div className="app">
      {!state.profile && !isScreen ? (
        <OnboardingView />
      ) : (
        <>
          {state.view === "home" && <HomeView />}
          {state.view === "join" && <JoinRoomView />}
          {(state.view === "lobby" || isScreen) &&
            (state.party ? (
              <PartyGameView />
            ) : state.game ? (
              <GameView />
            ) : state.uno ? (
              <UnoGameView />
            ) : state.color ? (
              <ColorGameView />
            ) : state.draw ? (
              <DrawGameView />
            ) : isScreen ? (
              state.room ? (
                <ScreenLobbyView />
              ) : (
                <ScreenWaitView />
              )
            ) : (
              <LobbyView />
            ))}
          {state.view === "lobby" && inGame && <GameChat />}
        </>
      )}
      <PhoneCameraViewer />
      {state.error && <Toast key={state.error} text={state.error} onDone={store.clearError} />}
    </div>
  );
}
