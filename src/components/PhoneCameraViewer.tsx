import { useEffect, useRef, useState } from "react";
import type { CameraDescription } from "../../shared/protocol";
import { subscribeCameraEvents } from "../lib/camera-link";
import { store, useAppState } from "../store";
import { Modal } from "./Modal";

type ViewerPhase = "waiting" | "connecting" | "live" | "failed";

interface Networks {
  publicUrl?: string;
}

function normalizeBase(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function cameraBaseUsable(base: string): boolean {
  try {
    const url = new URL(base);
    return (
      url.protocol === "https:" ||
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 3000): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === "complete") done();
    };
    const timer = window.setTimeout(done, timeoutMs);
    pc.addEventListener("icegatheringstatechange", onChange);
  });
}

function closePeer(pc: RTCPeerConnection | null): void {
  if (!pc) return;
  pc.ontrack = null;
  pc.onconnectionstatechange = null;
  pc.close();
}

/** 大屏端的「手机当摄像头」弹窗：配对后通过 WebRTC 接收视频。 */
function PhoneCameraDialog({
  code,
  conn,
  onClose,
}: {
  code: string;
  conn: "idle" | "connecting" | "open" | "reconnecting" | "closed";
  onClose: () => void;
}) {
  const [base, setBase] = useState(() => normalizeBase(location.origin));
  const [phase, setPhase] = useState<ViewerPhase>("waiting");
  const [peerConnected, setPeerConnected] = useState(false);
  const [copied, setCopied] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const resetPeerRef = useRef<() => void>(() => undefined);
  const handleSignalRef = useRef<(description: CameraDescription) => Promise<void>>(
    async () => undefined,
  );
  const cameraUrl = base ? `${base}/c/${code}` : "";
  const usable = base !== "" && cameraBaseUsable(base);
  const webRtcSupported = typeof window.RTCPeerConnection === "function";
  const localOnly =
    usable && (location.hostname === "localhost" || location.hostname === "127.0.0.1");

  function resetPeer(): void {
    const pc = peerRef.current;
    peerRef.current = null;
    closePeer(pc);
    if (videoRef.current) videoRef.current.srcObject = null;
  }
  resetPeerRef.current = resetPeer;

  async function handleSignal(description: CameraDescription): Promise<void> {
    if (description.type !== "offer") return;
    if (!webRtcSupported) {
      setPhase("failed");
      return;
    }
    resetPeer();
    const pc = new RTCPeerConnection({ iceServers: [] });
    peerRef.current = pc;
    pc.ontrack = (event) => {
      if (peerRef.current !== pc) return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => undefined);
      }
    };
    pc.onconnectionstatechange = () => {
      if (peerRef.current !== pc) return;
      if (pc.connectionState === "connected") setPhase("live");
      else if (pc.connectionState === "failed") setPhase("failed");
      else if (pc.connectionState === "disconnected") setPhase("connecting");
    };
    try {
      await pc.setRemoteDescription(description);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceGathering(pc);
      if (peerRef.current !== pc || !pc.localDescription) return;
      store.sendCameraSignal({ type: "answer", sdp: pc.localDescription.sdp });
      setPhase((current) => (current === "live" ? current : "connecting"));
    } catch {
      if (peerRef.current === pc) setPhase("failed");
    }
  }
  handleSignalRef.current = handleSignal;

  useEffect(() => {
    return subscribeCameraEvents((event) => {
      if (event.type === "peer") {
        setPeerConnected(event.connected);
        if (!event.connected) {
          resetPeerRef.current();
          setPhase("waiting");
        } else {
          setPhase((current) => (current === "live" ? current : "connecting"));
        }
        return;
      }
      if (event.type === "signal") void handleSignalRef.current(event.description);
    });
  }, []);

  useEffect(() => {
    if (!usable || !webRtcSupported) return;
    store.watchCamera(true);
    return () => {
      store.watchCamera(false);
      resetPeerRef.current();
    };
  }, [usable, webRtcSupported]);

  useEffect(() => {
    if (conn !== "open") {
      resetPeerRef.current();
      setPeerConnected(false);
      setPhase("waiting");
    }
  }, [conn]);

  useEffect(() => {
    let alive = true;
    fetch("/api/networks")
      .then((response) => response.json() as Promise<Networks>)
      .then((data) => {
        if (!alive) return;
        const publicBase = normalizeBase(data.publicUrl ?? "");
        setBase(publicBase || normalizeBase(location.origin));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const statusText =
    phase === "live"
      ? "实时画面"
      : phase === "failed"
        ? "连接失败：请关闭弹窗后，在手机上重新开启摄像头"
        : peerConnected
          ? "手机已连接，正在建立画面…"
          : "等待手机打开摄像头…";

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(cameraUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Modal
      open
      title="手机当摄像头"
      onClose={onClose}
      className="phone-camera-modal"
      closeLabel="关闭"
    >
      {usable && webRtcSupported ? (
        <section className="phone-camera-invite">
          <p className="setting-hint">
            用手机扫这个二维码，打开摄像头页面并点「开启摄像头」；画面只会出现在这个大屏上。
          </p>
          <div className="phone-camera-invite-row">
            <img
              className="phone-camera-qr"
              src={`/api/qr?text=${encodeURIComponent(cameraUrl)}`}
              alt="手机摄像头链接二维码"
            />
            <div className="phone-camera-link">
              <code>{cameraUrl}</code>
              <button type="button" className="btn btn-mini" onClick={() => void copy()}>
                {copied ? "已复制" : "复制链接"}
              </button>
              {localOnly && (
                <span className="setting-hint">
                  这是 localhost 本机地址，手机扫码打不开；请用线上 HTTPS
                  地址打开大屏，或在本机另开一个标签页测试。
                </span>
              )}
            </div>
          </div>
        </section>
      ) : (
        <p className="phone-camera-warning">
          {usable
            ? "当前浏览器不支持 WebRTC，无法接收手机摄像头画面。"
            : "实时摄像头需要 HTTPS。当前大屏是普通 HTTP 地址，无法让手机采集实时摄像头；请用线上 HTTPS 域名打开这个大屏，或使用「拍一张」。"}
        </p>
      )}

      <section className={`phone-camera-stage phase-${phase}`}>
        <video
          ref={videoRef}
          className="phone-camera-video"
          autoPlay
          playsInline
          muted
          aria-label="大屏收到的手机摄像头画面"
        />
        {phase !== "live" && <span className="phone-camera-status">{statusText}</span>}
      </section>

      <p className="phone-camera-note">
        {usable && <span className={`phone-camera-dot${phase === "live" ? " live" : ""}`} />}
        <span>{phase === "live" ? "实时画面" : statusText}</span>
      </p>
      <p className="setting-hint">
        视频由 WebRTC
        点对点传输，服务端只转发连接信令，不接收或存储画面。关闭弹窗或在手机上点停止后，摄像头会释放。
      </p>
    </Modal>
  );
}

/**
 * 大屏端入口：仅 /s 观战大屏与未参赛房主（角色 screen）显示。
 * 普通玩家不会看到入口，服务端也会拒绝其 camera.watch。
 */
export function PhoneCameraViewer() {
  const state = useAppState();
  const room = state.room;
  const canWatch = Boolean(
    room && state.you && (state.view === "screen" || state.you.role === "screen"),
  );
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!canWatch) setOpen(false);
  }, [canWatch]);

  if (!room || !canWatch) return null;
  return (
    <>
      {!open && (
        <button
          type="button"
          className="phone-camera-fab"
          onClick={() => setOpen(true)}
          aria-label="打开手机当摄像头"
        >
          📷 手机摄像头
        </button>
      )}
      {open && (
        <PhoneCameraDialog code={room.code} conn={state.conn} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
