import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { RoomPreview, RoomSeatView } from "../../shared/protocol";
import { lobbyMotion } from "../lib/lobby-motion";
import { store } from "../store";
import { createCandyWorld } from "./candyWorld";
import type { RoomWorld } from "./world";

export interface CandyRoomSceneHandle {
  setJoystick: (x: number, y: number) => void;
  sit: (seat?: number) => void;
  standUp: () => void;
}

interface CandyRoomSceneProps {
  preview: RoomPreview;
  profile: { name: string; avatar: { text: string; color: string } };
  mode: "join" | "lobby";
  phase: "day" | "night";
  season?: "normal" | "xmas";
  localId?: string;
  disabled?: boolean;
  onNearSeat?: (seat: number | null) => void;
  onSitRequest?: (seat: number) => void;
  onSeatSelect?: (seat: RoomSeatView) => void;
  onUnavailable: () => void;
}

/**
 * 糖果客厅：圆桌圆凳的简单 3D 房间，大厅和入座共用。
 * 座位、碰撞、同步逻辑和像素房一致，只是换了一套几何与配色。
 */
export const CandyRoomScene = forwardRef<CandyRoomSceneHandle, CandyRoomSceneProps>(
  function CandyRoomScene(props, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const worldRef = useRef<RoomWorld | null>(null);
    const latest = useRef(props);
    latest.current = props;

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const lobby = latest.current.mode === "lobby";
      const canvas = document.createElement("canvas");
      canvas.className = lobby ? "lobby-room-canvas" : "scene-canvas";
      canvas.setAttribute("aria-label", "糖果客厅：点地面或按 WASD 移动");
      const labelCanvas = document.createElement("canvas");
      labelCanvas.className = lobby ? "lobby-room-label" : "scene-label-canvas";
      labelCanvas.setAttribute("aria-hidden", "true");
      container.append(canvas, labelCanvas);

      let world: RoomWorld;
      try {
        world = createCandyWorld(
          canvas,
          labelCanvas,
          latest.current.preview,
          latest.current.profile,
          {
            onNearSeat: (seat) => latest.current.onNearSeat?.(seat),
            onSitRequest: (seat) => latest.current.onSitRequest?.(seat),
            onSeatSelect: (seat) => latest.current.onSeatSelect?.(seat),
            onUnavailable: () => latest.current.onUnavailable(),
          },
          {
            mode: latest.current.mode,
            phase: latest.current.phase,
            season: latest.current.season ?? "normal",
            lobby: lobby
              ? {
                  localId: latest.current.localId ?? "",
                  onMove: (x, z, facing) => store.movePlayer(x, z, facing),
                }
              : undefined,
          },
        );
      } catch (error) {
        console.error("[candy-room] WebGL 初始化失败", error);
        canvas.remove();
        labelCanvas.remove();
        latest.current.onUnavailable();
        return;
      }
      worldRef.current = world;
      world.setLobbyMotion(lobbyMotion.values());

      const unsubscribe = lobbyMotion.subscribe(() => {
        worldRef.current?.setLobbyMotion(lobbyMotion.values());
      });
      const observer = new ResizeObserver(() => world.resize());
      observer.observe(container);
      const onVisibility = () => {
        if (document.visibilityState === "visible") world.resize();
      };
      document.addEventListener("visibilitychange", onVisibility);

      return () => {
        unsubscribe();
        observer.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
        world.dispose();
        canvas.remove();
        labelCanvas.remove();
        worldRef.current = null;
      };
    }, []);

    useEffect(() => {
      worldRef.current?.setPreview(props.preview);
      worldRef.current?.setLobbyMotion(lobbyMotion.values());
    }, [props.preview]);

    useEffect(() => {
      worldRef.current?.setProfile(props.profile);
    }, [props.profile]);

    useEffect(() => {
      worldRef.current?.setDisabled(Boolean(props.disabled));
    }, [props.disabled]);

    useImperativeHandle(
      ref,
      () => ({
        setJoystick: (x: number, y: number) => worldRef.current?.setJoystick(x, y),
        sit: (seat?: number) => worldRef.current?.sit(seat),
        standUp: () => worldRef.current?.standUp(),
      }),
      [],
    );

    return (
      <div
        ref={containerRef}
        className={props.mode === "lobby" ? "lobby-room-scene" : "scene-canvas-wrap"}
      />
    );
  },
);
