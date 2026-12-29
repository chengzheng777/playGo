export type CapState = "ok" | "warn" | "no";

export interface Capability {
  id: string;
  label: string;
  state: CapState;
  detail: string;
}

interface MotionCtor {
  requestPermission?: () => Promise<"granted" | "denied">;
}

interface ConnectionLike {
  effectiveType?: string;
}

/** 这台设备在浏览器里到底能调用什么，供「设置 · 设备检测」展示 */
export function probeCapabilities(): Capability[] {
  if (typeof window === "undefined") return [];

  const secure = window.isSecureContext;
  const list: Capability[] = [];

  const touchPoints = navigator.maxTouchPoints ?? 0;
  list.push({
    id: "touch",
    label: "多点触控",
    state: touchPoints > 0 ? "ok" : "warn",
    detail: touchPoints > 0 ? `最多同时 ${touchPoints} 点` : "没有触屏，只能用鼠标",
  });

  const vibrate = typeof navigator.vibrate === "function";
  list.push({
    id: "vibrate",
    label: "震动",
    state: vibrate ? "ok" : "no",
    detail: vibrate ? "可调用（iPhone 不会震）" : "浏览器不支持",
  });

  const gamepad = typeof navigator.getGamepads === "function";
  list.push({
    id: "gamepad",
    label: "蓝牙手柄",
    state: gamepad ? "ok" : "no",
    detail: gamepad ? "系统配对后，按一下手柄按键" : "浏览器不支持 Gamepad API",
  });

  const hasMotion = "DeviceMotionEvent" in window;
  const hasOrientation = "DeviceOrientationEvent" in window;
  let motionState: CapState = "ok";
  let motionDetail = "可以读方向和加速度";
  if (!hasMotion || !hasOrientation) {
    motionState = "no";
    motionDetail = "浏览器不提供方向传感器";
  } else if (!secure) {
    motionState = "warn";
    motionDetail = "需要 HTTPS；当前是 http";
  }
  list.push({ id: "motion", label: "陀螺仪 / 加速度", state: motionState, detail: motionDetail });

  const media = typeof navigator.mediaDevices?.getUserMedia === "function";
  list.push({
    id: "camera-stream",
    label: "实时相机",
    state: !media ? "no" : secure ? "ok" : "warn",
    detail: !media
      ? "浏览器不提供实时相机"
      : secure
        ? "可以预览 / 录像"
        : "需要 HTTPS；拍照不受影响",
  });

  const capture = "capture" in document.createElement("input");
  list.push({
    id: "camera-capture",
    label: "拍照",
    state: capture ? "ok" : "warn",
    detail: capture ? "走系统相机，不需要 HTTPS" : "可能只能从相册选文件",
  });

  const fullscreen = Boolean(document.fullscreenEnabled);
  list.push({
    id: "fullscreen",
    label: "全屏",
    state: fullscreen ? "ok" : "no",
    detail: fullscreen ? "可以进入全屏" : "iPhone Safari 不支持元素全屏",
  });

  const screenOrientation = screen.orientation;
  const orientationLabel: Record<string, string> = {
    "portrait-primary": "竖屏",
    "portrait-secondary": "竖屏（倒置）",
    "landscape-primary": "横屏",
    "landscape-secondary": "横屏（反向）",
  };
  list.push({
    id: "orientation",
    label: "屏幕方向",
    state: screenOrientation ? "ok" : "warn",
    detail: screenOrientation
      ? `当前：${orientationLabel[screenOrientation.type] ?? screenOrientation.type}`
      : "读不到方向",
  });

  const wakeLock = "wakeLock" in navigator;
  list.push({
    id: "wake-lock",
    label: "防息屏",
    state: !wakeLock ? "no" : secure ? "ok" : "warn",
    detail: !wakeLock ? "浏览器不支持" : secure ? "可以保持屏幕常亮" : "需要 HTTPS",
  });

  let webgl = false;
  try {
    const canvas = document.createElement("canvas");
    webgl = Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    webgl = false;
  }
  list.push({
    id: "webgl",
    label: "3D 渲染",
    state: webgl ? "ok" : "no",
    detail: webgl ? "糖果客厅可以正常渲染" : "会退化成 2D 座位图",
  });

  const audio = "AudioContext" in window || "webkitAudioContext" in window;
  list.push({
    id: "audio",
    label: "音效",
    state: audio ? "ok" : "no",
    detail: audio ? "需要先点一下页面才会响" : "不支持 Web Audio",
  });

  let storage = true;
  try {
    localStorage.setItem("playgo:probe", "1");
    localStorage.removeItem("playgo:probe");
  } catch {
    storage = false;
  }
  list.push({
    id: "storage",
    label: "本地存储",
    state: storage ? "ok" : "warn",
    detail: storage ? "记住昵称、外观和房间令牌" : "隐私模式下不可用",
  });

  const connection = (navigator as Navigator & { connection?: ConnectionLike }).connection;
  list.push({
    id: "network",
    label: "网络",
    state: navigator.onLine ? "ok" : "warn",
    detail: navigator.onLine
      ? `在线${connection?.effectiveType ? ` · ${connection.effectiveType}` : ""}`
      : "离线",
  });

  return list;
}

/** 陀螺仪授权接口（iOS 13+ 需要用户手势） */
export function motionPermission(): MotionCtor["requestPermission"] {
  if (typeof window === "undefined") return undefined;
  const ctor = window.DeviceMotionEvent as unknown as MotionCtor | undefined;
  return typeof ctor?.requestPermission === "function"
    ? ctor.requestPermission.bind(ctor)
    : undefined;
}
