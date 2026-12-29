import type { CameraDescription } from "../../shared/protocol";

export type CameraEvent =
  | { type: "peer"; connected: boolean }
  | { type: "signal"; description: CameraDescription };

type Listener = (event: CameraEvent) => void;

const listeners = new Set<Listener>();

export function emitCameraEvent(event: CameraEvent): void {
  for (const listener of [...listeners]) listener(event);
}

export function subscribeCameraEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
