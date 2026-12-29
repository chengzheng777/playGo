import { useEffect, useRef, useState } from "react";
import { type CameraDescription, isRoomCode, type ServerMessage } from "../../shared/protocol";

type StationPhase = "idle" | "requesting" | "waiting" | "connecting" | "live" | "error";

const PHASE_TEXT: Record<StationPhase, string> = {
  idle: "点「开启摄像头」，画面会出现在大屏上",
  requesting: "正在请求摄像头权限…",
  waiting: "已开启，等待大屏连接…",
  connecting: "大屏已连接，正在建立画面…",
  live: "已连接大屏",
  error: "摄像头未连接",
};

function mediaErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "没有授予摄像头权限，请在浏览器设置里允许后重试";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "没有找到可用的摄像头";
  if (name === "NotReadableError" || name === "AbortError") return "摄像头被占用，或暂时无法启动";
  return "无法打开摄像头，请确认设备可用后重试";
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

/** /c/:code：不进入 room.players 的独立摄像头页，只把视频经 WebRTC 传给大屏。 */
export function PhoneCameraStation({ code }: { code: string }) {
  const validCode = isRoomCode(code);
  const supported =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof window.RTCPeerConnection === "function";
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const mountedRef = useRef(false);
  const runRef = useRef(0);
  const hadViewerRef = useRef(false);
  const [phase, setPhase] = useState<StationPhase>("idle");
  const [hint, setHint] = useState("");
  const [roomState, setRoomState] = useState<"checking" | "ok" | "missing" | "error">("checking");
  const stopCameraRef = useRef<(message?: string) => void>(() => undefined);

  function stopPeer(): void {
    const pc = peerRef.current;
    peerRef.current = null;
    closePeer(pc);
  }

  function stopCamera(message = ""): void {
    runRef.current += 1;
    hadViewerRef.current = false;
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.close(1000);
    }
    stopPeer();
    streamRef.current?.getTracks().forEach((track) => {
      track.stop();
    });
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (!mountedRef.current) return;
    setPhase("idle");
    setHint(message);
  }
  stopCameraRef.current = stopCamera;

  function sendSignal(description: CameraDescription): void {
    const ws = wsRef.current;
    if (ws?.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        v: 1,
        type: "camera.signal",
        data: { description },
        ts: Date.now(),
      }),
    );
  }

  async function sendOffer(): Promise<void> {
    const stream = streamRef.current;
    if (!stream || peerRef.current) return;
    const pc = new RTCPeerConnection({ iceServers: [] });
    peerRef.current = pc;
    pc.onconnectionstatechange = () => {
      if (peerRef.current !== pc) return;
      if (pc.connectionState === "connected") {
        setPhase("live");
        setHint("大屏正在显示画面");
      } else if (pc.connectionState === "failed") {
        setPhase("error");
        setHint("视频连接失败，请点「重新连接」");
      } else if (pc.connectionState === "disconnected") {
        setHint("连接中断，正在等待恢复…");
      }
    };
    for (const track of stream.getVideoTracks()) pc.addTrack(track, stream);
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc);
      if (peerRef.current !== pc || !pc.localDescription) return;
      sendSignal({ type: "offer", sdp: pc.localDescription.sdp });
      setPhase("connecting");
      setHint(PHASE_TEXT.connecting);
    } catch {
      if (peerRef.current === pc) {
        setPhase("error");
        setHint("无法建立视频连接，请点「重新连接」");
      }
    }
  }

  function connectSignaling(): void {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}/ws`);
    wsRef.current = ws;
    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      ws.send(JSON.stringify({ v: 1, type: "camera.join", data: { code }, ts: Date.now() }));
    };
    ws.onmessage = (event) => {
      if (wsRef.current !== ws) return;
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      if (message.type === "camera.peer") {
        if (message.data.connected) {
          hadViewerRef.current = true;
          setHint("大屏已连接，正在建立画面…");
          void sendOffer();
          return;
        }
        if (hadViewerRef.current) {
          stopCamera("大屏已关闭，摄像头已停止；需要时请重新开启");
          return;
        }
        setPhase("waiting");
        setHint("已开启，等待大屏连接…");
        return;
      }
      if (message.type === "camera.signal" && message.data.description.type === "answer") {
        const pc = peerRef.current;
        if (!pc) return;
        if (pc.signalingState !== "have-local-offer") return;
        void pc.setRemoteDescription(message.data.description).catch(() => {
          if (peerRef.current === pc) {
            setPhase("error");
            setHint("视频连接失败，请点「重新连接」");
          }
        });
        return;
      }
      if (message.type === "error") {
        stopCamera(message.data.message);
      }
    };
    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      stopCamera("连接已断开，请重新开启摄像头");
    };
  }

  async function startCamera(): Promise<void> {
    if (!supported) return;
    if (streamRef.current || wsRef.current || peerRef.current) stopCamera("");
    const run = ++runRef.current;
    hadViewerRef.current = false;
    setPhase("requesting");
    setHint("");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
    } catch (error) {
      if (runRef.current !== run || !mountedRef.current) return;
      setPhase("error");
      setHint(mediaErrorMessage(error));
      return;
    }
    if (runRef.current !== run || !mountedRef.current) {
      stream.getTracks().forEach((track) => {
        track.stop();
      });
      return;
    }
    streamRef.current = stream;
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      void videoRef.current.play().catch(() => undefined);
    }
    stream.getVideoTracks().forEach((track) => {
      track.addEventListener(
        "ended",
        () => {
          if (streamRef.current === stream) stopCamera("摄像头已停止");
        },
        { once: true },
      );
    });
    setPhase("waiting");
    setHint("已开启，等待大屏连接…");
    connectSignaling();
  }

  useEffect(() => {
    mountedRef.current = true;
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && streamRef.current) {
        stopCameraRef.current("页面已切到后台，摄像头已停止；需要时请重新开启");
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      mountedRef.current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      stopCameraRef.current("");
    };
  }, []);

  useEffect(() => {
    if (!validCode) return;
    let alive = true;
    setRoomState("checking");
    fetch(`/api/rooms/${code}`, { cache: "no-store" })
      .then((response) => {
        if (!alive) return;
        setRoomState(response.ok ? "ok" : response.status === 404 ? "missing" : "error");
      })
      .catch(() => {
        if (alive) setRoomState("error");
      });
    return () => {
      alive = false;
    };
  }, [code, validCode]);

  if (!validCode) {
    return (
      <div className="camera-station camera-station-message">
        <h1>摄像头链接无效</h1>
        <p>请在大屏上重新打开「手机当摄像头」二维码。</p>
      </div>
    );
  }
  if (roomState === "checking") {
    return (
      <div className="camera-station camera-station-message">
        <h1>正在检查房间…</h1>
      </div>
    );
  }
  if (roomState === "missing") {
    return (
      <div className="camera-station camera-station-message">
        <h1>房间已失效</h1>
        <p>请让大屏重新打开「手机当摄像头」二维码。</p>
      </div>
    );
  }
  if (roomState === "error") {
    return (
      <div className="camera-station camera-station-message">
        <h1>连不上房间</h1>
        <p>请确认手机和服务器在同一个可访问的网络里，然后重新打开链接。</p>
      </div>
    );
  }
  if (!supported) {
    return (
      <div className="camera-station camera-station-message">
        <h1>实时摄像头需要 HTTPS</h1>
        <p>
          当前页面不是安全上下文，或浏览器不支持摄像头 / WebRTC。请用 HTTPS
          打开大屏给出的摄像头链接（本机调试可用 localhost）。拍照等旧能力不受影响。
        </p>
      </div>
    );
  }

  const active = phase === "waiting" || phase === "connecting" || phase === "live";
  const showOverlay = phase !== "live";
  const overlayDetail = hint && hint !== PHASE_TEXT[phase] ? hint : "";
  return (
    <div className="camera-station">
      <header className="camera-station-head">
        <span className="camera-station-brand">playGo</span>
        <span>手机摄像头 · 房间 {code}</span>
      </header>
      <main className="camera-station-main">
        <div className={`camera-station-stage phase-${phase}`}>
          <video
            ref={videoRef}
            className="camera-station-video"
            autoPlay
            playsInline
            muted
            aria-label="手机摄像头本机预览"
          />
          {showOverlay && (
            <div className="camera-station-overlay">
              <strong>{PHASE_TEXT[phase]}</strong>
              {overlayDetail && <span>{overlayDetail}</span>}
            </div>
          )}
          {phase === "live" && <span className="camera-station-live">实时 · 大屏可见</span>}
        </div>
        <p className="camera-station-note">
          只申请摄像头，不申请麦克风；画面经 WebRTC 直接传给大屏，不经过服务器存储。
          切到后台会自动停止。
        </p>
        {active ? (
          <div className="camera-station-actions">
            <button
              type="button"
              className="btn btn-danger camera-station-stop"
              onClick={() => stopCamera("摄像头已停止")}
            >
              停止摄像头
            </button>
          </div>
        ) : (
          <div className="camera-station-actions">
            <button
              type="button"
              className="btn btn-primary camera-station-start"
              onClick={() => void startCamera()}
            >
              {phase === "requesting"
                ? "正在请求权限…"
                : phase === "error"
                  ? "重新开启摄像头"
                  : "开启摄像头"}
            </button>
          </div>
        )}
        {hint && !active && <p className="camera-station-hint">{hint}</p>}
        {phase === "requesting" && (
          <p className="camera-station-hint">请在系统弹窗里允许摄像头权限。</p>
        )}
      </main>
    </div>
  );
}
