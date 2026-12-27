import { useEffect, useRef, useState } from "react";
import { type Capability, motionPermission, probeCapabilities } from "../lib/capabilities";
import { type Look, setLook, useLook } from "../lib/look";
import { Modal } from "./Modal";

const LOOK_LABEL: Record<Look, string> = {
  candy: "糖果客厅",
  xmas: "糖果圣诞",
  pixel: "像素房",
};

const ORIENTATION_LABEL: Record<string, string> = {
  "portrait-primary": "竖屏",
  "portrait-secondary": "竖屏（倒置）",
  "landscape-primary": "横屏",
  "landscape-secondary": "横屏（反向）",
};

function cameraErrorText(error: unknown): string {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "摄像头权限被拒绝";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "没有找到摄像头";
  if (name === "NotReadableError" || name === "AbortError") return "摄像头被占用";
  return "无法打开实时相机";
}

/** 设置 · 设备检测：不用进房间就能看这台设备支持什么，并能当场试 */
export function DeviceSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { look } = useLook();
  const [caps, setCaps] = useState<Capability[]>([]);
  const [pads, setPads] = useState<Gamepad[]>([]);
  const [tilt, setTilt] = useState<{ alpha: number; beta: number; gamma: number } | null>(null);
  const [motionHint, setMotionHint] = useState("");
  const [buzzHint, setBuzzHint] = useState("");
  const [orientation, setOrientation] = useState("");
  const [photo, setPhoto] = useState<{ url: string; width: number; height: number } | null>(null);
  const [liveCamera, setLiveCamera] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraHint, setCameraHint] = useState("");
  const [wakeOn, setWakeOn] = useState(false);
  const [wakeHint, setWakeHint] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const mediaRequestRef = useRef(0);
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const tiltHandler = useRef<((event: DeviceOrientationEvent) => void) | null>(null);

  const motionCap = caps.find((cap) => cap.id === "motion");
  const vibrateCap = caps.find((cap) => cap.id === "vibrate");
  const gamepadCap = caps.find((cap) => cap.id === "gamepad");
  const cameraCap = caps.find((cap) => cap.id === "camera-stream");
  const wakeCap = caps.find((cap) => cap.id === "wake-lock");

  useEffect(() => {
    if (!open) return;
    setCaps(probeCapabilities());
    setBuzzHint("");
    setMotionHint("");
    setCameraHint("");
    setCameraBusy(false);
    setLiveCamera(false);
    setWakeHint("");
    setWakeOn(false);
    setTilt(null);
  }, [open]);

  // 手柄状态：打开时轮询
  useEffect(() => {
    if (!open) return;
    const read = () => {
      const list = navigator.getGamepads?.() ?? [];
      setPads(list.filter((pad): pad is Gamepad => Boolean(pad)));
    };
    read();
    const timer = window.setInterval(read, 500);
    window.addEventListener("gamepadconnected", read);
    window.addEventListener("gamepaddisconnected", read);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("gamepadconnected", read);
      window.removeEventListener("gamepaddisconnected", read);
    };
  }, [open]);

  // 屏幕方向
  useEffect(() => {
    if (!open) return;
    const update = () => setOrientation(screen.orientation?.type ?? "");
    update();
    screen.orientation?.addEventListener("change", update);
    return () => screen.orientation?.removeEventListener("change", update);
  }, [open]);

  // 照片预览 URL 释放
  useEffect(() => {
    return () => {
      if (photo) URL.revokeObjectURL(photo.url);
    };
  }, [photo]);

  // 关闭弹窗 / 卸载：释放摄像机轨道、Wake Lock 和传感器监听
  useEffect(() => {
    if (!open) return;
    return () => {
      mediaRequestRef.current += 1;
      const stream = liveStreamRef.current;
      liveStreamRef.current = null;
      stream?.getTracks().forEach((track) => {
        track.stop();
      });
      if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
      const sentinel = wakeRef.current;
      wakeRef.current = null;
      if (sentinel) void sentinel.release().catch(() => undefined);
      if (tiltHandler.current) {
        window.removeEventListener("deviceorientation", tiltHandler.current);
        tiltHandler.current = null;
      }
    };
  }, [open]);

  // 实时预览 video 渲染出来后再绑定流
  useEffect(() => {
    if (!open || !liveCamera) return;
    const video = liveVideoRef.current;
    const stream = liveStreamRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    void video.play().catch(() => undefined);
  }, [open, liveCamera]);

  function buzz() {
    if (typeof navigator.vibrate !== "function") return;
    const ok = navigator.vibrate([30, 40, 60]);
    setBuzzHint(ok ? "已发送震动" : "这次没震动起来");
    window.setTimeout(() => setBuzzHint(""), 2000);
  }

  function startTilt() {
    if (tiltHandler.current) return;
    const handler = (event: DeviceOrientationEvent) => {
      setTilt({
        alpha: Math.round(event.alpha ?? 0),
        beta: Math.round(event.beta ?? 0),
        gamma: Math.round(event.gamma ?? 0),
      });
    };
    tiltHandler.current = handler;
    window.addEventListener("deviceorientation", handler);
    setMotionHint("正在读取…转动手机看看");
  }

  async function requestTilt() {
    const request = motionPermission();
    if (!request) {
      startTilt();
      return;
    }
    try {
      const result = await request();
      if (result === "granted") startTilt();
      else setMotionHint("权限被拒绝");
    } catch {
      setMotionHint("这台设备不允许授权");
    }
  }

  function releaseLiveMedia(): void {
    mediaRequestRef.current += 1;
    const stream = liveStreamRef.current;
    liveStreamRef.current = null;
    stream?.getTracks().forEach((track) => {
      track.stop();
    });
    if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
  }

  function stopLiveCamera(): void {
    releaseLiveMedia();
    setLiveCamera(false);
    setCameraBusy(false);
    setCameraHint("");
  }

  async function startLiveCamera(): Promise<void> {
    if (liveStreamRef.current || cameraBusy) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraHint("浏览器不支持实时相机");
      return;
    }
    const request = ++mediaRequestRef.current;
    setCameraBusy(true);
    setCameraHint("正在请求摄像头…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (request !== mediaRequestRef.current || !openRef.current) {
        stream.getTracks().forEach((track) => {
          track.stop();
        });
        return;
      }
      liveStreamRef.current = stream;
      stream.getVideoTracks().forEach((track) => {
        track.addEventListener(
          "ended",
          () => {
            if (liveStreamRef.current === stream) stopLiveCamera();
          },
          { once: true },
        );
      });
      setLiveCamera(true);
      setCameraHint("实时预览中（只在本机）");
    } catch (error) {
      if (request === mediaRequestRef.current && openRef.current) {
        setCameraHint(cameraErrorText(error));
      }
    } finally {
      if (request === mediaRequestRef.current && openRef.current) setCameraBusy(false);
    }
  }

  function releaseWake(): void {
    const sentinel = wakeRef.current;
    wakeRef.current = null;
    setWakeOn(false);
    if (sentinel) void sentinel.release().catch(() => undefined);
  }

  async function toggleWake(): Promise<void> {
    if (wakeRef.current) {
      releaseWake();
      setWakeHint("已释放");
      return;
    }
    if (!("wakeLock" in navigator)) {
      setWakeHint("浏览器不支持");
      return;
    }
    setWakeHint("正在申请…");
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      if (!openRef.current) {
        void sentinel.release().catch(() => undefined);
        return;
      }
      wakeRef.current = sentinel;
      sentinel.addEventListener("release", () => {
        if (wakeRef.current !== sentinel) return;
        wakeRef.current = null;
        if (openRef.current) {
          setWakeOn(false);
          setWakeHint("已释放");
        }
      });
      setWakeOn(true);
      setWakeHint("保持亮屏中");
    } catch {
      if (openRef.current) setWakeHint("申请被拒绝");
    }
  }

  function pickPhoto(file: File | undefined) {
    if (!file) return;
    if (photo) URL.revokeObjectURL(photo.url);
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      setPhoto({ url, width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => setPhoto({ url, width: 0, height: 0 });
    image.src = url;
  }

  return (
    <Modal open={open} title="设置 · 设备检测" onClose={onClose} className="device-settings">
      <section className="settings-block">
        <h4>外观</h4>
        <div className="segmented look-switch">
          {(Object.keys(LOOK_LABEL) as Look[]).map((value) => (
            <button
              key={value}
              type="button"
              className={look === value ? "on" : ""}
              onClick={() => setLook(value)}
            >
              {LOOK_LABEL[value]}
            </button>
          ))}
        </div>
        <p className="settings-tip">外观只影响这台设备，别人看到的不变。</p>
      </section>

      <section className="settings-block">
        <h4>设备能力</h4>
        <ul className="cap-list">
          {caps.map((cap) => (
            <li key={cap.id} className={`cap-row cap-${cap.state}`}>
              <i className="cap-dot" aria-hidden="true" />
              <span className="cap-name">{cap.label}</span>
              <span className="cap-detail">{cap.detail}</span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn btn-ghost btn-mini"
          onClick={() => setCaps(probeCapabilities())}
        >
          重新检测
        </button>
      </section>

      <section className="settings-block">
        <h4>动手试试</h4>

        <div className="test-row">
          <span className="test-name">震动</span>
          <button
            type="button"
            className="btn btn-mini"
            disabled={vibrateCap?.state !== "ok"}
            onClick={buzz}
          >
            震一下
          </button>
          <span className="test-value">{buzzHint}</span>
        </div>

        <div className="test-row">
          <span className="test-name">手柄</span>
          <span className="test-value">
            {gamepadCap?.state !== "ok"
              ? "浏览器不支持"
              : pads.length > 0
                ? pads.map((pad) => pad.id).join(" / ")
                : "未连接；按一下手柄任意键"}
          </span>
        </div>

        <div className="test-row">
          <span className="test-name">陀螺仪</span>
          {motionCap?.state === "ok" ? (
            <button type="button" className="btn btn-mini" onClick={requestTilt}>
              请求授权
            </button>
          ) : (
            <span className="test-value">{motionCap?.detail ?? "不可用"}</span>
          )}
          <span className="test-value">
            {tilt
              ? `α ${tilt.alpha}° · β ${tilt.beta}° · γ ${tilt.gamma}°`
              : motionHint || (motionCap?.state === "ok" ? "还没开始读" : "")}
          </span>
        </div>

        <div className="test-row">
          <span className="test-name">拍照</span>
          <button type="button" className="btn btn-mini" onClick={() => fileRef.current?.click()}>
            拍一张
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="visually-hidden"
            onChange={(event) => {
              pickPhoto(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          {photo ? (
            <span className="test-value">
              <img className="test-photo" src={photo.url} alt="刚拍的照片" />
              {photo.width}×{photo.height}
            </span>
          ) : (
            <span className="test-value">走系统相机，不需要 HTTPS</span>
          )}
        </div>

        <div className="test-row">
          <span className="test-name">实时相机</span>
          {liveCamera ? (
            <button type="button" className="btn btn-mini" onClick={stopLiveCamera}>
              停止预览
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-mini"
              disabled={cameraCap?.state !== "ok" || cameraBusy}
              onClick={() => void startLiveCamera()}
            >
              {cameraBusy ? "请求中…" : "实时预览"}
            </button>
          )}
          <span className="test-value">
            {liveCamera ? (
              <video
                ref={liveVideoRef}
                className="test-live-video"
                autoPlay
                playsInline
                muted
                aria-label="实时相机预览"
              />
            ) : (
              cameraHint ||
              (cameraCap?.state === "ok" ? "只在本机预览，不上传" : (cameraCap?.detail ?? "不可用"))
            )}
          </span>
        </div>

        <div className="test-row">
          <span className="test-name">防息屏</span>
          <button
            type="button"
            className="btn btn-mini"
            disabled={!wakeOn && wakeCap?.state !== "ok"}
            onClick={() => void toggleWake()}
          >
            {wakeOn ? "释放" : "保持亮屏"}
          </button>
          <span className="test-value">{wakeHint || wakeCap?.detail || "不可用"}</span>
        </div>

        <div className="test-row">
          <span className="test-name">屏幕方向</span>
          <span className="test-value">
            {ORIENTATION_LABEL[orientation] ?? (orientation || "未知")}
          </span>
        </div>
      </section>

      <p className="settings-tip">
        {window.isSecureContext
          ? "当前是安全上下文：陀螺仪、实时相机、防息屏可用（以浏览器支持为准）；局域网 http 下这些能力会被禁用。"
          : "当前不是安全上下文：陀螺仪、实时相机、防息屏会被浏览器禁用；拍照、震动、手柄、触屏不受影响。"}
      </p>
    </Modal>
  );
}
