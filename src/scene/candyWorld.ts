import * as THREE from "three";
import type { Role, RoomPreview, RoomSeatView } from "../../shared/protocol";
import {
  buildChairSpots,
  buildColliders,
  CHAIR_SEAT_Y,
  type ChairSpot,
  type Collider,
  cameraView,
  chairNearPoint,
  ENTRY,
  isNearSeat,
  nearestEmptyChair,
  type Point,
  ROOM,
  resolveMovement,
  seatCenter,
  seatStand,
  TABLE_RADIUS,
  TABLE_TOP_Y,
} from "./layout";
import type {
  LobbyMotion,
  LobbyOptions,
  LocalProfile,
  RoomWorld,
  RoomWorldCallbacks,
} from "./world";

interface CandyWorldOptions {
  mode?: "join" | "lobby";
  phase?: "day" | "night";
  /** 季节皮肤：normal 保持原糖果客厅，xmas 额外挂圣诞装饰 */
  season?: "normal" | "xmas";
  lobby?: LobbyOptions;
}

type CandyPhase = "day" | "night";
type AvatarPose = "stand" | "sit";
type AvatarKind = "player" | "host" | "me";

interface AvatarLabel {
  name: string;
  avatarText: string;
  color: string;
  offline: boolean;
  kind: AvatarKind;
  hostScreen: boolean;
}

interface AvatarHandle {
  group: THREE.Group;
  shirt: THREE.MeshStandardMaterial;
  label: AvatarLabel;
  pose: AvatarPose;
}

interface SitState {
  seat: number;
  mode: "sit" | "stand";
  elapsed: number;
  from: Point;
  to: Point;
  fromY: number;
  toY: number;
  requested: boolean;
}

interface LobbyPair {
  id: string;
  role: Role;
  ready: boolean;
  spot: ChairSpot | null;
  standing: AvatarHandle;
  seated: AvatarHandle | null;
  x: number;
  z: number;
  facing: number;
  renderX: number;
  renderZ: number;
  renderFacing: number;
  seatedNow: boolean;
}

/** 30fps 上限，和像素房保持一致 */
const RENDER_INTERVAL_MS = 33;
const WALK_SPEED = 3.2;
const SIT_SECONDS = 0.35;
const STAND_SECONDS = 0.25;
const NEAR_DISTANCE = 0.74;
const LOBBY_SEND_INTERVAL_MS = 90;
const LOBBY_SEND_EPSILON = 0.015;
const CAMERA_FOV = 34;
/** 俯视 45° 时，房间对角在屏幕横向上的投影宽度 */
const ROOM_SPAN = 14.2;
const BASE_CAMERA_DISTANCE = 17.1;
const SEATED_Y = CHAIR_SEAT_Y + 0.07;
/** 房主大屏位旁边站人的位置 */
const HOST_SPOT: Point = { x: -4.45, z: -0.55 };
const STAND_LABEL_Y = 1.9;
const SIT_LABEL_Y = 1.5;

const SEAT_COLORS: readonly number[] = [0xff8f80, 0xffc14d, 0x6ecbff, 0xb892ff, 0x6fe3b8, 0xffa45c];
const BALLOON_COLORS: readonly number[] = [
  0xff8f80, 0xffc14d, 0x6ecbff, 0x6fe3b8, 0xb892ff, 0xffa45c,
];
const CONFETTI_COLORS: readonly number[] = [
  0xff8f80, 0xffc14d, 0x6ecbff, 0x6fe3b8, 0xb892ff, 0xfff1dc,
];
const BALLOON_SPOTS: readonly (readonly [number, number, number])[] = [
  [-4.85, 2.62, -3.15],
  [-4.5, 2.38, 2.75],
  [4.75, 2.72, -3.05],
  [4.35, 2.45, 2.45],
  [-1.35, 2.78, -3.85],
  [2.1, 2.55, 3.5],
];

/** 圣诞皮肤配色：深绿 + 圣诞红，点缀金色和雪白 */
const XMAS_PALETTE = {
  treeDark: 0x2f7a52,
  treeLight: 0x3a8b5e,
  red: 0xc0392b,
  gold: 0xffd166,
  blue: 0x5aa9e6,
  snow: 0xfff8e8,
  trunk: 0x7a4a2c,
  cocoa: 0x5a3226,
} as const;

/** 圣诞帽复用的几何与材质，normal 模式为 null，不会多建资源 */
interface SantaHatAssets {
  cone: THREE.ConeGeometry;
  brim: THREE.TorusGeometry;
  pom: THREE.SphereGeometry;
  red: THREE.MeshStandardMaterial;
  white: THREE.MeshStandardMaterial;
}

interface GarlandSpot {
  x: number;
  y: number;
  z: number;
}

const MOVE_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

function ease(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function lerpAngle(from: number, to: number, t: number): number {
  return normalizeAngle(from + normalizeAngle(to - from) * t);
}

/** 固定种子，保证每次进房间的纹理和纸屑位置一致 */
function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0xffffffff;
  };
}

function makeCanvasTexture(
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
): THREE.CanvasTexture {
  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  const ctx = source.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  paint(ctx);
  const texture = new THREE.CanvasTexture(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** 木色地板：横向木板 + 错缝 + 木纹线 */
function createFloorTexture(phase: CandyPhase): THREE.CanvasTexture {
  const base = phase === "night" ? "#d98a45" : "#f2a94f";
  const plank = phase === "night" ? "#cf7f3c" : "#f8b664";
  const seam = phase === "night" ? "#a9642c" : "#d0863a";
  const grain = phase === "night" ? "#e5a05a" : "#ffd08c";
  const random = seededRandom(phase === "night" ? 23 : 17);
  const texture = makeCanvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 256);
    for (let row = 0; row < 8; row++) {
      const top = row * 32;
      ctx.fillStyle = row % 2 === 0 ? plank : base;
      ctx.fillRect(0, top, 256, 30);
      ctx.fillStyle = seam;
      ctx.fillRect(0, top + 30, 256, 2);
      const joint = Math.floor(random() * 240);
      ctx.fillRect(joint, top, 2, 30);
      for (let line = 0; line < 7; line++) {
        const y = top + 4 + Math.floor(random() * 22);
        const x = Math.floor(random() * 200);
        const length = 26 + Math.floor(random() * 52);
        ctx.strokeStyle = random() > 0.55 ? grain : seam;
        ctx.globalAlpha = 0.2 + random() * 0.2;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(x + length * 0.3, y - 2, x + length * 0.7, y + 2, x + length, y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3.5, 2.7);
  return texture;
}

function createSkyTexture(phase: CandyPhase): THREE.CanvasTexture {
  const texture = makeCanvasTexture(8, 256, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, 256);
    if (phase === "night") {
      gradient.addColorStop(0, "#3a1c4e");
      gradient.addColorStop(0.55, "#87446b");
      gradient.addColorStop(1, "#ff9a6a");
    } else {
      gradient.addColorStop(0, "#a9dcff");
      gradient.addColorStop(1, "#eef9ff");
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 8, 256);
  });
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/** 后墙窗外：白天有云和太阳，夜里是星星和月亮 */
function createWindowTexture(phase: CandyPhase): THREE.CanvasTexture {
  const random = seededRandom(phase === "night" ? 71 : 53);
  const texture = makeCanvasTexture(512, 320, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, 320);
    if (phase === "night") {
      gradient.addColorStop(0, "#211a44");
      gradient.addColorStop(1, "#6c3b6b");
    } else {
      gradient.addColorStop(0, "#bfe9ff");
      gradient.addColorStop(1, "#f6fdff");
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 512, 320);
    if (phase === "night") {
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = random() > 0.7 ? "#ffe9a8" : "#e8e2ff";
        ctx.globalAlpha = 0.5 + random() * 0.5;
        const size = random() > 0.85 ? 4 : 2;
        ctx.fillRect(Math.floor(random() * 512), Math.floor(random() * 210), size, size);
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#ffeecb";
      ctx.beginPath();
      ctx.arc(388, 86, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f3ddb4";
      ctx.beginPath();
      ctx.arc(399, 78, 7, 0, Math.PI * 2);
      ctx.arc(376, 98, 5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#ffe9a8";
      ctx.beginPath();
      ctx.arc(392, 78, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
      for (const [x, y, scale] of [
        [120, 108, 1],
        [250, 74, 0.8],
        [338, 150, 0.65],
        [80, 210, 0.55],
      ]) {
        ctx.beginPath();
        ctx.ellipse(x, y, 58 * scale, 22 * scale, 0, 0, Math.PI * 2);
        ctx.ellipse(x + 38 * scale, y + 6 * scale, 42 * scale, 18 * scale, 0, 0, Math.PI * 2);
        ctx.ellipse(x - 42 * scale, y + 8 * scale, 36 * scale, 15 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // 玻璃反光
    ctx.strokeStyle = "rgba(255, 255, 255, 0.38)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(52, 270);
    ctx.lineTo(212, 40);
    ctx.moveTo(132, 286);
    ctx.lineTo(292, 56);
    ctx.stroke();
  });
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/** xmas 窗外雪景：浅蓝天空 + 白色雪地 + 飘雪点，尺寸和窗玻璃一致 */
function createSnowWindowTexture(phase: CandyPhase): THREE.CanvasTexture {
  const random = seededRandom(phase === "night" ? 311 : 293);
  const night = phase === "night";
  const texture = makeCanvasTexture(512, 320, (ctx) => {
    const sky = ctx.createLinearGradient(0, 0, 0, 320);
    if (night) {
      sky.addColorStop(0, "#1b2a52");
      sky.addColorStop(0.6, "#334b78");
      sky.addColorStop(1, "#7b93b8");
    } else {
      sky.addColorStop(0, "#bfe9ff");
      sky.addColorStop(1, "#eefaff");
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 512, 320);

    if (night) {
      ctx.fillStyle = "#ffeecb";
      ctx.beginPath();
      ctx.arc(402, 72, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f0dcb2";
      ctx.beginPath();
      ctx.arc(412, 64, 6, 0, Math.PI * 2);
      ctx.arc(391, 81, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // 远处雪松
    ctx.fillStyle = night ? "#24404a" : "#9fd3c2";
    for (const [x, baseY, scale] of [
      [78, 232, 0.9],
      [142, 238, 0.62],
      [356, 234, 0.8],
      [438, 240, 0.58],
    ]) {
      for (let layer = 0; layer < 3; layer++) {
        const width = (46 - layer * 11) * scale;
        const top = baseY - (86 - layer * 22) * scale;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x - width / 2, baseY - layer * 10);
        ctx.lineTo(x + width / 2, baseY - layer * 10);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 雪地
    ctx.fillStyle = night ? "#c6d8ef" : "#ffffff";
    ctx.beginPath();
    ctx.moveTo(0, 252);
    ctx.bezierCurveTo(120, 226, 210, 258, 320, 240);
    ctx.bezierCurveTo(410, 226, 470, 242, 512, 232);
    ctx.lineTo(512, 320);
    ctx.lineTo(0, 320);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = night ? "#a9c1de" : "#dceffa";
    ctx.beginPath();
    ctx.moveTo(0, 288);
    ctx.bezierCurveTo(150, 268, 260, 296, 384, 278);
    ctx.bezierCurveTo(440, 270, 480, 282, 512, 276);
    ctx.lineTo(512, 320);
    ctx.lineTo(0, 320);
    ctx.closePath();
    ctx.fill();

    // 飘雪
    for (let index = 0; index < 58; index++) {
      ctx.fillStyle = index % 7 === 0 && night ? "#ffe9a8" : "#ffffff";
      ctx.globalAlpha = 0.55 + random() * 0.45;
      const size = random() > 0.86 ? 4 : 2;
      ctx.fillRect(Math.floor(random() * 512), Math.floor(random() * 300), size, size);
    }
    ctx.globalAlpha = 1;

    // 玻璃反光
    ctx.strokeStyle = "rgba(255, 255, 255, 0.32)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(52, 270);
    ctx.lineTo(212, 40);
    ctx.moveTo(132, 286);
    ctx.lineTo(292, 56);
    ctx.stroke();
  });
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/** 左墙电视：playGo + 房间码 */
function createTvTexture(code: string): THREE.CanvasTexture {
  const texture = makeCanvasTexture(512, 300, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 0, 512, 300);
    gradient.addColorStop(0, "#3d2152");
    gradient.addColorStop(0.6, "#6e3760");
    gradient.addColorStop(1, "#b65a63");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 512, 300);

    ctx.fillStyle = "rgba(255, 248, 232, 0.08)";
    ctx.beginPath();
    ctx.arc(430, 58, 86, 0, Math.PI * 2);
    ctx.arc(70, 260, 66, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = "center";
    ctx.fillStyle = "#fff8e8";
    ctx.font = '800 78px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText("playGo", 256, 118);

    ctx.fillStyle = "#ffd166";
    ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText("房 间 码", 256, 164);

    ctx.fillStyle = "#fff3d0";
    ctx.font = '800 80px "SFMono-Regular", "Cascadia Mono", Consolas, monospace';
    ctx.fillText(code, 256, 248);

    ctx.fillStyle = "rgba(255, 248, 232, 0.5)";
    for (let index = 0; index < 3; index++) {
      ctx.beginPath();
      ctx.arc(256 - 26 + index * 26, 278, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.textAlign = "start";
  });
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function isLightColor(hex: string): boolean {
  const value = hex.replace("#", "");
  if (value.length !== 6) return false;
  const r = Number.parseInt(value.slice(0, 2), 16) / 255;
  const g = Number.parseInt(value.slice(2, 4), 16) / 255;
  const b = Number.parseInt(value.slice(4, 6), 16) / 255;
  return r * 0.299 + g * 0.587 + b * 0.114 > 0.62;
}

function labelBorderColor(label: AvatarLabel): string {
  if (label.offline) return "#9aa0a6";
  if (label.kind === "host") return "#f2b544";
  if (label.kind === "me") return "#ff7a6b";
  return label.color;
}

function makeAvatarLabel(
  who: LocalProfile,
  kind: AvatarKind,
  offline: boolean,
  hostScreen = false,
): AvatarLabel {
  return {
    name: who.name,
    avatarText: who.avatar.text,
    color: who.avatar.color,
    offline,
    kind,
    hostScreen,
  };
}

function createNullWorld(): RoomWorld {
  const noop = (): void => {};
  return {
    resize: noop,
    setPreview: noop,
    setProfile: noop,
    setDisabled: noop,
    setJoystick: noop,
    setLobbyMotion: noop,
    sit: noop,
    standUp: noop,
    dispose: noop,
  };
}

/**
 * 糖果客厅：圆桌、圆凳、胶囊小人的简单 3D 房间。
 * 座位、碰撞与移动规则全部复用 layout.ts，只重做几何、材质与灯光。
 */
export function createCandyWorld(
  canvas: HTMLCanvasElement,
  labelCanvas: HTMLCanvasElement,
  initialPreview: RoomPreview,
  profile: LocalProfile,
  callbacks: RoomWorldCallbacks,
  options: {
    mode?: "join" | "lobby";
    phase?: "day" | "night";
    season?: "normal" | "xmas";
    lobby?: LobbyOptions;
  },
): RoomWorld {
  try {
    return buildCandyWorld(canvas, labelCanvas, initialPreview, profile, callbacks, options);
  } catch (error) {
    console.error("[candy-world] WebGL 初始化失败", error);
    callbacks.onUnavailable("no-webgl");
    return createNullWorld();
  }
}

function buildCandyWorld(
  canvas: HTMLCanvasElement,
  labelCanvas: HTMLCanvasElement,
  initialPreview: RoomPreview,
  profile: LocalProfile,
  callbacks: RoomWorldCallbacks,
  options: CandyWorldOptions,
): RoomWorld {
  const phase: CandyPhase = options.phase === "night" ? "night" : "day";
  const isXmas = options.season === "xmas";
  const isLobby = options.mode === "lobby" && options.lobby !== undefined;
  const lobbyOptions = isLobby ? options.lobby : undefined;
  const reducedMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = phase === "night" ? 0.95 : 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 100);
  const cameraTarget = new THREE.Vector3(0, 1.15, -0.2);
  const cameraEye = new THREE.Vector3(9.6, 8.6, 11.8);
  const cameraDirection = cameraEye.clone().sub(cameraTarget).normalize();
  camera.position.copy(cameraEye);
  camera.lookAt(cameraTarget);

  const labelCtx = labelCanvas.getContext("2d");
  let labelWidth = 1;
  let labelHeight = 1;
  let labelScale = 1;
  const labelProjection = new THREE.Vector3();

  const textures = new Set<THREE.Texture>();
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  /** 灯串用 InstancedMesh 合并 draw call，dispose 时需要单独释放实例缓冲 */
  const instancedMeshes: THREE.InstancedMesh[] = [];
  const trackTexture = <T extends THREE.Texture>(texture: T): T => {
    textures.add(texture);
    return texture;
  };
  const trackMaterial = <T extends THREE.Material>(material: T): T => {
    materials.add(material);
    return material;
  };
  const trackGeometry = <T extends THREE.BufferGeometry>(geometry: T): T => {
    geometries.add(geometry);
    return geometry;
  };

  // ---------- 天空与灯光 ----------
  const skyTexture = trackTexture(createSkyTexture(phase));
  scene.background = skyTexture;

  const hemi = new THREE.HemisphereLight(
    phase === "night" ? 0xa98bff : 0xfff4dd,
    phase === "night" ? 0x3a1c4e : 0xffd9a8,
    phase === "night" ? 0.55 : 1.1,
  );
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(
    phase === "night" ? 0xffc48c : 0xfff1d6,
    phase === "night" ? 1.7 : 2.6,
  );
  sun.position.set(6.5, 12, 7.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -9;
  sun.shadow.camera.right = 9;
  sun.shadow.camera.top = 9;
  sun.shadow.camera.bottom = -9;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 40;
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 4;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);

  const fill = new THREE.DirectionalLight(
    phase === "night" ? 0x9d7bff : 0xbfe4ff,
    phase === "night" ? 0.9 : 0.5,
  );
  fill.position.set(-7, 6, -4);
  scene.add(fill);

  // ---------- 纹理与材质 ----------
  const floorTexture = trackTexture(createFloorTexture(phase));
  floorTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  const wallColor = phase === "night" ? 0xfff4e8 : 0xfffdf6;
  const wainscotColor = isXmas ? XMAS_PALETTE.treeDark : phase === "night" ? 0xe0655a : 0x2fb394;
  const floorMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ map: floorTexture, roughness: 0.92, metalness: 0 }),
  );
  const wallMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.92, metalness: 0 }),
  );
  const wainscotMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: wainscotColor, roughness: 0.88, metalness: 0 }),
  );
  const trimMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xfff1dc, roughness: 0.85, metalness: 0 }),
  );
  const rugMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: isXmas ? XMAS_PALETTE.red : phase === "night" ? 0xf3c8bd : 0xffe3dc,
      roughness: 0.95,
      metalness: 0,
    }),
  );
  const rugBorderMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: isXmas ? XMAS_PALETTE.treeDark : 0xffb3a7,
      roughness: 0.9,
      metalness: 0,
    }),
  );
  const tableTopMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xffd6b8, roughness: 0.85, metalness: 0 }),
  );
  const tableRimMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: isXmas ? XMAS_PALETTE.red : 0xff8e80,
      roughness: 0.8,
      metalness: 0,
    }),
  );
  const tableLegMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xfff0dc, roughness: 0.85, metalness: 0 }),
  );
  const stoolLegMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xfff1de, roughness: 0.85, metalness: 0 }),
  );
  const curtainMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: isXmas ? XMAS_PALETTE.red : 0xff9f8f,
      roughness: 0.9,
      metalness: 0,
    }),
  );
  const lampBaseMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xffb3a0, roughness: 0.8, metalness: 0 }),
  );
  const lampStemMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xffe0c2, roughness: 0.8, metalness: 0 }),
  );
  const lampBulbMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xfff3c8,
      emissive: 0xffc04d,
      emissiveIntensity: phase === "night" ? 2.6 : 1.9,
      roughness: 0.4,
      metalness: 0,
    }),
  );
  const skinMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xffd9b3, roughness: 0.85, metalness: 0 }),
  );
  const offlineSkinMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xc9c3bd, roughness: 0.85, metalness: 0 }),
  );
  const hairMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x6b4a3f, roughness: 0.9, metalness: 0 }),
  );
  const offlineHairMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.9, metalness: 0 }),
  );
  const eyeMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x4b342c, roughness: 0.5, metalness: 0 }),
  );
  const balloonMaterials = BALLOON_COLORS.map((color) =>
    trackMaterial(new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0 })),
  );
  const seatMaterials = SEAT_COLORS.map((color) =>
    trackMaterial(new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0 })),
  );
  const confettiMaterials = CONFETTI_COLORS.map((color) =>
    trackMaterial(new THREE.MeshBasicMaterial({ color })),
  );

  const tvTexture = trackTexture(createTvTexture(initialPreview.code));
  const tvMaterial = trackMaterial(new THREE.MeshBasicMaterial({ map: tvTexture }));
  const windowTexture = trackTexture(
    isXmas ? createSnowWindowTexture(phase) : createWindowTexture(phase),
  );
  const windowMaterial = trackMaterial(new THREE.MeshBasicMaterial({ map: windowTexture }));

  // ---------- 共享几何 ----------
  const unitBox = trackGeometry(new THREE.BoxGeometry(1, 1, 1));
  const floorGeometry = trackGeometry(new THREE.PlaneGeometry(12, 9));
  const rugGeometry = trackGeometry(new THREE.CircleGeometry(3.35, 56));
  const rugBorderGeometry = trackGeometry(new THREE.RingGeometry(3.35, 3.55, 56));
  const tableTopGeometry = trackGeometry(
    new THREE.CylinderGeometry(TABLE_RADIUS, TABLE_RADIUS, 0.22, 40),
  );
  const tableRimGeometry = trackGeometry(new THREE.TorusGeometry(TABLE_RADIUS, 0.09, 12, 56));
  const tableLegGeometry = trackGeometry(new THREE.CylinderGeometry(0.16, 0.19, 0.78, 12));
  const seatGeometry = trackGeometry(new THREE.CylinderGeometry(0.44, 0.42, 0.14, 24));
  const stoolLegGeometry = trackGeometry(new THREE.CylinderGeometry(0.075, 0.095, 0.5, 10));
  const stoolBaseGeometry = trackGeometry(new THREE.CylinderGeometry(0.26, 0.29, 0.06, 16));
  const ringGeometry = trackGeometry(new THREE.RingGeometry(0.48, 0.6, 32));
  const balloonGeometry = trackGeometry(new THREE.SphereGeometry(0.3, 20, 16));
  const stringGeometry = trackGeometry(new THREE.CylinderGeometry(0.008, 0.008, 1.2, 4));
  const confettiGeometry = trackGeometry(new THREE.BoxGeometry(0.14, 0.018, 0.07));
  const capsuleGeometry = trackGeometry(new THREE.CapsuleGeometry(0.28, 0.5, 6, 16));
  const headGeometry = trackGeometry(new THREE.SphereGeometry(0.24, 24, 18));
  const hairGeometry = trackGeometry(
    new THREE.SphereGeometry(0.248, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
  );
  const eyeGeometry = trackGeometry(new THREE.SphereGeometry(0.035, 8, 8));
  const lampBaseGeometry = trackGeometry(new THREE.CylinderGeometry(0.18, 0.22, 0.08, 20));
  const lampStemGeometry = trackGeometry(new THREE.CylinderGeometry(0.032, 0.032, 0.36, 10));
  const lampBulbGeometry = trackGeometry(new THREE.SphereGeometry(0.16, 20, 16));
  const windowPlaneGeometry = trackGeometry(new THREE.PlaneGeometry(2.4, 1.5));
  const tvPlaneGeometry = trackGeometry(new THREE.PlaneGeometry(2.5, 1.45));

  function block(
    parent: THREE.Object3D,
    width: number,
    height: number,
    depth: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(unitBox, material);
    mesh.scale.set(width, height, depth);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function addMesh(
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  // ---------- 房间 ----------
  const room = new THREE.Group();
  scene.add(room);

  const floor = new THREE.Mesh(floorGeometry, floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  room.add(floor);

  const rug = new THREE.Mesh(rugGeometry, rugMaterial);
  rug.rotation.x = -Math.PI / 2;
  rug.position.y = 0.012;
  rug.receiveShadow = true;
  room.add(rug);

  const rugBorder = new THREE.Mesh(rugBorderGeometry, rugBorderMaterial);
  rugBorder.rotation.x = -Math.PI / 2;
  rugBorder.position.y = 0.013;
  rugBorder.receiveShadow = true;
  room.add(rugBorder);

  // 背墙与左墙（近侧切开，不挡镜头）
  block(room, 12.2, 3.4, 0.24, wallMaterial, 0, 1.7, -4.62);
  block(room, 0.24, 3.4, 9.2, wallMaterial, -5.92, 1.7, 0);
  block(room, 12.2, 0.95, 0.06, wainscotMaterial, 0, 0.475, -4.49);
  block(room, 0.06, 0.95, 9.2, wainscotMaterial, -5.79, 0.475, 0);
  block(room, 12.2, 0.08, 0.1, trimMaterial, 0, 0.99, -4.5);
  block(room, 0.1, 0.08, 9.2, trimMaterial, -5.8, 0.99, 0);
  block(room, 12.2, 0.12, 0.1, trimMaterial, 0, 0.06, -4.5);
  block(room, 0.1, 0.12, 9.2, trimMaterial, -5.8, 0.06, 0);

  // 后墙窗 + 窗帘
  const windowGroup = new THREE.Group();
  windowGroup.position.set(2.35, 2.2, -4.47);
  room.add(windowGroup);
  const windowPlane = new THREE.Mesh(windowPlaneGeometry, windowMaterial);
  windowPlane.position.z = 0.01;
  windowGroup.add(windowPlane);
  block(windowGroup, 2.7, 0.14, 0.12, trimMaterial, 0, 0.82, 0.04);
  block(windowGroup, 2.7, 0.14, 0.12, trimMaterial, 0, -0.82, 0.04);
  block(windowGroup, 0.14, 1.78, 0.12, trimMaterial, -1.28, 0, 0.04);
  block(windowGroup, 0.14, 1.78, 0.12, trimMaterial, 1.28, 0, 0.04);
  block(windowGroup, 2.55, 0.07, 0.07, trimMaterial, 0, 0, 0.07);
  block(windowGroup, 0.07, 1.6, 0.07, trimMaterial, 0, 0, 0.07);
  block(windowGroup, 2.9, 0.1, 0.32, trimMaterial, 0, -0.9, 0.12);
  block(windowGroup, 0.26, 2.0, 0.14, curtainMaterial, -1.56, 0, 0.1);
  block(windowGroup, 0.26, 2.0, 0.14, curtainMaterial, 1.56, 0, 0.1);

  // 左墙电视 + 电视柜
  const tvGroup = new THREE.Group();
  tvGroup.position.set(-5.77, 2.0, -0.65);
  room.add(tvGroup);
  block(tvGroup, 0.12, 1.7, 2.7, trimMaterial, -0.05, 0, 0);
  const tvScreen = new THREE.Mesh(tvPlaneGeometry, tvMaterial);
  tvScreen.rotation.y = Math.PI / 2;
  tvScreen.position.x = 0.02;
  tvGroup.add(tvScreen);
  block(room, 0.5, 0.7, 2.3, trimMaterial, -5.55, 0.35, -0.65);
  block(room, 0.56, 0.08, 2.4, tableRimMaterial, -5.55, 0.72, -0.65);

  // 电视柜上的糖果罐
  const jarMaterials = [seatMaterials[0], seatMaterials[2], seatMaterials[4]];
  for (let index = 0; index < jarMaterials.length; index++) {
    const jar = new THREE.Mesh(
      trackGeometry(new THREE.CylinderGeometry(0.1, 0.09, 0.22, 12)),
      jarMaterials[index],
    );
    jar.position.set(-5.48, 0.87, -1.35 + index * 0.48);
    jar.castShadow = true;
    jar.receiveShadow = true;
    room.add(jar);
    const lid = new THREE.Mesh(
      trackGeometry(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 12)),
      trimMaterial,
    );
    lid.position.set(-5.48, 1.0, -1.35 + index * 0.48);
    lid.castShadow = true;
    room.add(lid);
  }

  // ---------- 圆桌 ----------
  const table = new THREE.Group();
  room.add(table);
  const tableTop = new THREE.Mesh(tableTopGeometry, tableTopMaterial);
  tableTop.position.y = TABLE_TOP_Y - 0.11;
  tableTop.castShadow = true;
  tableTop.receiveShadow = true;
  table.add(tableTop);
  const tableRim = new THREE.Mesh(tableRimGeometry, tableRimMaterial);
  tableRim.rotation.x = -Math.PI / 2;
  tableRim.position.y = TABLE_TOP_Y - 0.04;
  tableRim.castShadow = true;
  table.add(tableRim);
  for (let index = 0; index < 4; index++) {
    const angle = (index / 4) * Math.PI * 2 + Math.PI / 4;
    addMesh(
      table,
      tableLegGeometry,
      tableLegMaterial,
      Math.cos(angle) * 1.3,
      0.39,
      Math.sin(angle) * 1.3,
    );
  }

  // 桌灯：自发光球 + 点光
  const lamp = new THREE.Group();
  lamp.position.y = TABLE_TOP_Y;
  table.add(lamp);
  addMesh(lamp, lampBaseGeometry, lampBaseMaterial, 0, 0.04, 0);
  addMesh(lamp, lampStemGeometry, lampStemMaterial, 0, 0.24, 0);
  const lampBulb = addMesh(lamp, lampBulbGeometry, lampBulbMaterial, 0, 0.5, 0);
  const lampLight = new THREE.PointLight(0xffc07a, phase === "night" ? 8 : 5, 7, 2);
  lampLight.position.set(0, 0.58, 0);
  lamp.add(lampLight);
  const lampBaseIntensity = lampLight.intensity;
  lampBulb.castShadow = false;

  // ---------- 装饰：气球与纸屑 ----------
  const balloons: { group: THREE.Group; phase: number }[] = [];
  const stringMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xfff1dc, roughness: 0.9, metalness: 0 }),
  );
  for (let index = 0; index < BALLOON_SPOTS.length; index++) {
    const spot = BALLOON_SPOTS[index];
    if (!spot) continue;
    const [x, y, z] = spot;
    const balloon = new THREE.Group();
    balloon.position.set(x, y, z);
    const material = balloonMaterials[index % balloonMaterials.length];
    if (!material) continue;
    const sphere = new THREE.Mesh(balloonGeometry, material);
    sphere.scale.set(1, 1.14, 1);
    sphere.castShadow = true;
    balloon.add(sphere);
    const string = new THREE.Mesh(stringGeometry, stringMaterial);
    string.position.y = -0.82;
    balloon.add(string);
    room.add(balloon);
    balloons.push({ group: balloon, phase: index * 0.9 });
  }

  const confettiRandom = seededRandom(101);
  for (let index = 0; index < 42; index++) {
    let x = 0;
    let z = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      x = (confettiRandom() - 0.5) * 10.4;
      z = (confettiRandom() - 0.5) * 8.2;
      if (Math.hypot(x, z) > TABLE_RADIUS + 0.6) break;
    }
    const material = confettiMaterials[index % confettiMaterials.length];
    if (!material) continue;
    const piece = new THREE.Mesh(confettiGeometry, material);
    piece.position.set(x, 0.022, z);
    piece.rotation.y = confettiRandom() * Math.PI;
    piece.rotation.z = (confettiRandom() - 0.5) * 0.3;
    piece.castShadow = false;
    piece.receiveShadow = false;
    room.add(piece);
  }

  // ---------- 圣诞皮肤（仅 season === "xmas" 时构建） ----------
  let hatAssets: SantaHatAssets | null = null;

  /** 帽子挂在 headGroup 上，小人坐下/站起/走动时自动跟随 */
  function addSantaHat(headGroup: THREE.Group): void {
    const assets = hatAssets;
    if (!assets) return;
    const hat = new THREE.Group();
    hat.position.set(0, 0.17, 0);
    hat.rotation.z = -0.14;
    hat.rotation.x = -0.05;
    const brim = new THREE.Mesh(assets.brim, assets.white);
    brim.rotation.x = Math.PI / 2;
    brim.castShadow = false;
    hat.add(brim);
    const cone = new THREE.Mesh(assets.cone, assets.red);
    cone.position.y = 0.16;
    cone.castShadow = false;
    hat.add(cone);
    const pom = new THREE.Mesh(assets.pom, assets.white);
    pom.position.set(0, 0.32, 0);
    hat.add(pom);
    headGroup.add(hat);
  }

  function buildXmasDecor(): void {
    const redMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({ color: XMAS_PALETTE.red, roughness: 0.72, metalness: 0 }),
    );
    const whiteMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({ color: XMAS_PALETTE.snow, roughness: 0.78, metalness: 0 }),
    );
    const treeDarkMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        color: XMAS_PALETTE.treeDark,
        roughness: 0.88,
        metalness: 0,
      }),
    );
    const treeLightMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        color: XMAS_PALETTE.treeLight,
        roughness: 0.88,
        metalness: 0,
      }),
    );
    const trunkMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({ color: XMAS_PALETTE.trunk, roughness: 0.92, metalness: 0 }),
    );
    const goldMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        color: XMAS_PALETTE.gold,
        emissive: XMAS_PALETTE.gold,
        emissiveIntensity: 0.16,
        roughness: 0.38,
        metalness: 0.08,
      }),
    );

    // 红绿拼色地毯：红毯 + 墨绿内环，保留原有粉色地毯的层次
    const rugRing = new THREE.Mesh(
      trackGeometry(new THREE.RingGeometry(2.1, 2.5, 48)),
      treeLightMaterial,
    );
    rugRing.rotation.x = -Math.PI / 2;
    rugRing.position.y = 0.014;
    rugRing.receiveShadow = true;
    room.add(rugRing);

    // ---------- 圣诞树：树干 + 3 层圆锥 + 发光星星 ----------
    const tree = new THREE.Group();
    tree.position.set(4.1, 0, -3.0);
    room.add(tree);

    const trunk = new THREE.Mesh(
      trackGeometry(new THREE.CylinderGeometry(0.1, 0.14, 0.55, 10)),
      trunkMaterial,
    );
    trunk.position.y = 0.275;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    tree.add(trunk);

    const coneGeometry = trackGeometry(new THREE.ConeGeometry(1, 1, 16));
    const treeTiers: readonly {
      radius: number;
      height: number;
      centerY: number;
      material: THREE.Material;
    }[] = [
      { radius: 0.72, height: 0.8, centerY: 0.9, material: treeDarkMaterial },
      { radius: 0.56, height: 0.66, centerY: 1.27, material: treeLightMaterial },
      { radius: 0.4, height: 0.52, centerY: 1.64, material: treeDarkMaterial },
    ];
    for (const tier of treeTiers) {
      const cone = new THREE.Mesh(coneGeometry, tier.material);
      cone.scale.set(tier.radius, tier.height, tier.radius);
      cone.position.y = tier.centerY;
      cone.castShadow = true;
      cone.receiveShadow = true;
      tree.add(cone);
    }

    const starMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        color: XMAS_PALETTE.gold,
        emissive: XMAS_PALETTE.gold,
        emissiveIntensity: phase === "night" ? 2.4 : 1.8,
        roughness: 0.35,
        metalness: 0,
      }),
    );
    const star = new THREE.Mesh(trackGeometry(new THREE.OctahedronGeometry(0.16, 0)), starMaterial);
    star.position.y = 1.98;
    star.castShadow = false;
    tree.add(star);

    // 10~14 颗小彩球，半径 0.06~0.09
    const ornamentGeometry = trackGeometry(new THREE.SphereGeometry(1, 12, 10));
    const ornamentMaterials = [
      XMAS_PALETTE.red,
      XMAS_PALETTE.gold,
      XMAS_PALETTE.blue,
      XMAS_PALETTE.snow,
    ].map((color) =>
      trackMaterial(
        new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.2,
          roughness: 0.35,
          metalness: 0.05,
        }),
      ),
    );
    const ornamentRandom = seededRandom(20261225);
    const ornamentTiers = [
      { y: 0.7, radius: 0.6, count: 5, offset: 0.2 },
      { y: 1.1, radius: 0.44, count: 4, offset: 0.7 },
      { y: 1.5, radius: 0.32, count: 3, offset: 0.35 },
    ];
    let ornamentIndex = 0;
    for (const tier of ornamentTiers) {
      for (let index = 0; index < tier.count; index++) {
        const angle = tier.offset + (index / tier.count) * Math.PI * 2;
        const radius = tier.radius * (0.82 + ornamentRandom() * 0.24);
        const material = ornamentMaterials[ornamentIndex % ornamentMaterials.length];
        ornamentIndex += 1;
        if (!material) continue;
        const ball = new THREE.Mesh(ornamentGeometry, material);
        ball.scale.setScalar(0.06 + ornamentRandom() * 0.03);
        ball.position.set(
          Math.cos(angle) * radius,
          tier.y + ornamentRandom() * 0.12,
          Math.sin(angle) * radius,
        );
        ball.castShadow = false;
        ball.receiveShadow = false;
        tree.add(ball);
      }
    }

    // 暖色树灯：强度刻意压小，交给星星自发光
    const treeLight = new THREE.PointLight(0xffb46b, phase === "night" ? 3.2 : 2.1, 4.6, 2);
    treeLight.position.set(4.1, 1.4, -2.3);
    room.add(treeLight);

    // ---------- 树下礼物：大小不一的盒子 + 十字丝带 ----------
    const ribbonMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffe8b0,
        roughness: 0.45,
        metalness: 0.15,
      }),
    );
    const gifts: readonly {
      x: number;
      z: number;
      width: number;
      height: number;
      depth: number;
      rotation: number;
      material: THREE.Material;
    }[] = [
      {
        x: 3.62,
        z: -2.55,
        width: 0.44,
        height: 0.32,
        depth: 0.4,
        rotation: -0.28,
        material: redMaterial,
      },
      {
        x: 4.62,
        z: -2.52,
        width: 0.34,
        height: 0.26,
        depth: 0.3,
        rotation: 0.34,
        material: treeLightMaterial,
      },
      {
        x: 3.98,
        z: -2.18,
        width: 0.28,
        height: 0.2,
        depth: 0.26,
        rotation: 0.12,
        material: goldMaterial,
      },
      {
        x: 4.66,
        z: -3.15,
        width: 0.3,
        height: 0.24,
        depth: 0.28,
        rotation: -0.5,
        material: redMaterial,
      },
    ];
    for (const gift of gifts) {
      const giftGroup = new THREE.Group();
      giftGroup.position.set(gift.x, gift.height / 2, gift.z);
      giftGroup.rotation.y = gift.rotation;
      room.add(giftGroup);
      block(giftGroup, gift.width, gift.height, gift.depth, gift.material, 0, 0, 0);
      block(
        giftGroup,
        gift.width * 1.02,
        0.03,
        0.07,
        ribbonMaterial,
        0,
        gift.height / 2 + 0.012,
        0,
      );
      block(
        giftGroup,
        0.07,
        0.03,
        gift.depth * 1.02,
        ribbonMaterial,
        0,
        gift.height / 2 + 0.012,
        0,
      );
    }

    // ---------- 后墙花环 + 红色蝴蝶结 ----------
    const wreathGroup = new THREE.Group();
    wreathGroup.position.set(-1.6, 2.0, -4.37);
    room.add(wreathGroup);
    const wreath = new THREE.Mesh(
      trackGeometry(new THREE.TorusGeometry(0.4, 0.12, 10, 24)),
      treeDarkMaterial,
    );
    wreath.castShadow = true;
    wreath.receiveShadow = true;
    wreathGroup.add(wreath);
    const bowLeft = block(wreathGroup, 0.2, 0.13, 0.07, redMaterial, -0.1, -0.43, 0.06);
    bowLeft.rotation.z = 0.45;
    const bowRight = block(wreathGroup, 0.2, 0.13, 0.07, redMaterial, 0.1, -0.43, 0.06);
    bowRight.rotation.z = -0.45;
    const bowKnot = new THREE.Mesh(
      trackGeometry(new THREE.SphereGeometry(0.065, 12, 10)),
      redMaterial,
    );
    bowKnot.position.set(0, -0.43, 0.1);
    wreathGroup.add(bowKnot);
    const bowTailLeft = block(wreathGroup, 0.07, 0.16, 0.05, redMaterial, -0.07, -0.55, 0.05);
    bowTailLeft.rotation.z = 0.22;
    const bowTailRight = block(wreathGroup, 0.07, 0.16, 0.05, redMaterial, 0.08, -0.54, 0.05);
    bowTailRight.rotation.z = -0.2;

    // ---------- 两面墙的彩球灯串（InstancedMesh 合并 draw call） ----------
    const vineMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({
        color: XMAS_PALETTE.treeDark,
        roughness: 0.9,
        metalness: 0,
      }),
    );
    block(room, 11.2, 0.035, 0.035, vineMaterial, 0, 1.13, -4.44);
    block(room, 0.035, 0.035, 9.0, vineMaterial, -5.71, 1.13, 0);
    const garlandSpots: GarlandSpot[] = [];
    for (let x = -5.55; x <= 5.55 + 1e-6; x += 0.555) {
      garlandSpots.push({ x, y: 1.06, z: -4.4 });
    }
    for (let z = -4.0; z <= 4.0 + 1e-6; z += 0.55) {
      garlandSpots.push({ x: -5.68, y: 1.06, z });
    }
    const garlandGeometry = trackGeometry(new THREE.SphereGeometry(0.06, 12, 10));
    const garlandMaterials = [XMAS_PALETTE.red, XMAS_PALETTE.treeLight, XMAS_PALETTE.gold].map(
      (color) =>
        trackMaterial(
          new THREE.MeshStandardMaterial({
            color,
            emissive: color,
            emissiveIntensity: phase === "night" ? 1.25 : 0.65,
            roughness: 0.45,
            metalness: 0,
          }),
        ),
    );
    const buckets: GarlandSpot[][] = [[], [], []];
    for (let index = 0; index < garlandSpots.length; index++) {
      const spot = garlandSpots[index];
      const bucket = buckets[index % buckets.length];
      if (spot && bucket) bucket.push(spot);
    }
    for (let index = 0; index < buckets.length; index++) {
      const spots = buckets[index];
      const material = garlandMaterials[index];
      if (!spots || spots.length === 0 || !material) continue;
      const mesh = new THREE.InstancedMesh(garlandGeometry, material, spots.length);
      const matrix = new THREE.Matrix4();
      for (let slot = 0; slot < spots.length; slot++) {
        const spot = spots[slot];
        if (!spot) continue;
        matrix.makeTranslation(spot.x, spot.y, spot.z);
        mesh.setMatrixAt(slot, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      room.add(mesh);
      instancedMeshes.push(mesh);
    }
    const garlandLight = new THREE.PointLight(0xffd7a0, phase === "night" ? 2 : 1.3, 6, 2);
    garlandLight.position.set(-2.2, 1.55, -3.6);
    room.add(garlandLight);

    // ---------- 桌上一盘曲奇 + 一杯热可可（小体量，不抢戏） ----------
    const plate = new THREE.Mesh(
      trackGeometry(new THREE.CylinderGeometry(0.3, 0.28, 0.03, 18)),
      whiteMaterial,
    );
    plate.position.set(-0.88, 1.015, 0.42);
    plate.castShadow = true;
    plate.receiveShadow = true;
    table.add(plate);
    const cookieMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xb5793f, roughness: 0.9, metalness: 0 }),
    );
    const cookieGeometry = trackGeometry(new THREE.CylinderGeometry(0.085, 0.085, 0.025, 10));
    for (const [x, z] of [
      [-1.0, 0.46],
      [-0.79, 0.53],
      [-0.9, 0.3],
    ]) {
      const cookie = new THREE.Mesh(cookieGeometry, cookieMaterial);
      cookie.position.set(x, 1.043, z);
      cookie.castShadow = true;
      cookie.receiveShadow = true;
      table.add(cookie);
    }
    const mug = new THREE.Mesh(
      trackGeometry(new THREE.CylinderGeometry(0.075, 0.068, 0.16, 14)),
      redMaterial,
    );
    mug.position.set(0.86, 1.08, 0.38);
    mug.castShadow = true;
    mug.receiveShadow = true;
    table.add(mug);
    const cocoaMaterial = trackMaterial(
      new THREE.MeshStandardMaterial({ color: XMAS_PALETTE.cocoa, roughness: 0.5, metalness: 0 }),
    );
    const cocoa = new THREE.Mesh(
      trackGeometry(new THREE.CylinderGeometry(0.065, 0.065, 0.008, 14)),
      cocoaMaterial,
    );
    cocoa.position.set(0.86, 1.155, 0.38);
    table.add(cocoa);

    // ---------- 圣诞帽共享资源 ----------
    hatAssets = {
      cone: trackGeometry(new THREE.ConeGeometry(0.17, 0.3, 16)),
      brim: trackGeometry(new THREE.TorusGeometry(0.185, 0.046, 8, 16)),
      pom: trackGeometry(new THREE.SphereGeometry(0.058, 10, 8)),
      red: redMaterial,
      white: whiteMaterial,
    };
  }

  if (isXmas) buildXmasDecor();

  // ---------- 可重建的家具与人物 ----------
  let preview = initialPreview;
  let chairGroup: THREE.Group | null = null;
  const highlights = new Map<number, THREE.Mesh>();
  let chairSpots: ChairSpot[] = [];
  let colliders: Collider[] = [];
  let seatedGroup: THREE.Group | null = null;
  let seatedHandles: AvatarHandle[] = [];
  let hostHandle: AvatarHandle | null = null;
  let lastSeatSignature = "";
  let disabled = false;

  function disposeChairGroup(): void {
    if (!chairGroup) return;
    chairGroup.removeFromParent();
    for (const highlight of highlights.values()) {
      const material = highlight.material;
      if (material instanceof THREE.Material) {
        materials.delete(material);
        material.dispose();
      }
    }
    highlights.clear();
    chairGroup = null;
  }

  function buildChairs(): void {
    disposeChairGroup();
    const group = new THREE.Group();
    chairGroup = group;
    room.add(group);
    for (const spot of chairSpots) {
      const stool = new THREE.Group();
      stool.position.set(spot.x, 0, spot.z);
      group.add(stool);
      const seatMaterial =
        seatMaterials[
          ((spot.seat % seatMaterials.length) + seatMaterials.length) % seatMaterials.length
        ];
      if (seatMaterial) addMesh(stool, seatGeometry, seatMaterial, 0, CHAIR_SEAT_Y, 0);
      addMesh(stool, stoolLegGeometry, stoolLegMaterial, 0, 0.3, 0);
      addMesh(stool, stoolBaseGeometry, stoolLegMaterial, 0, 0.03, 0);

      const highlightMaterial = new THREE.MeshStandardMaterial({
        color: 0x39d99a,
        emissive: 0x1f9c6d,
        emissiveIntensity: 1.8,
        roughness: 0.5,
        metalness: 0,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      materials.add(highlightMaterial);
      const highlight = new THREE.Mesh(ringGeometry, highlightMaterial);
      highlight.rotation.x = -Math.PI / 2;
      highlight.position.set(spot.x, 0.02, spot.z);
      highlight.castShadow = false;
      highlight.receiveShadow = false;
      highlight.visible = false;
      group.add(highlight);
      highlights.set(spot.seat, highlight);
    }
  }

  function refreshChairLayout(): void {
    chairSpots = buildChairSpots(preview.seats);
    colliders = buildColliders(chairSpots);
    buildChairs();
    if (nearSeat !== null && !chairSpots.some((spot) => spot.seat === nearSeat && !spot.occupied)) {
      setNearSeat(null);
    }
  }

  function placeSeatedAvatar(handle: AvatarHandle, spot: ChairSpot): void {
    const center = seatCenter(spot);
    handle.group.position.set(center.x, SEATED_Y, center.z);
    handle.group.rotation.y = Math.atan2(-center.x, -center.z);
  }

  function createAvatar(
    who: LocalProfile,
    pose: AvatarPose,
    kind: AvatarKind,
    offline = false,
    hostScreen = false,
  ): AvatarHandle {
    const group = new THREE.Group();
    const seated = pose === "sit";
    const shirt = new THREE.MeshStandardMaterial({
      color: offline ? 0x9aa0a6 : who.avatar.color,
      roughness: 0.82,
      metalness: 0,
    });
    materials.add(shirt);

    const body = new THREE.Mesh(capsuleGeometry, shirt);
    body.position.y = seated ? 0.45 : 0.56;
    if (seated) body.scale.y = 0.8;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const headGroup = new THREE.Group();
    headGroup.position.y = seated ? 0.96 : 1.26;
    group.add(headGroup);

    const head = new THREE.Mesh(headGeometry, offline ? offlineSkinMaterial : skinMaterial);
    head.castShadow = true;
    head.receiveShadow = true;
    headGroup.add(head);

    const hair = new THREE.Mesh(hairGeometry, offline ? offlineHairMaterial : hairMaterial);
    hair.position.set(0, 0.02, -0.012);
    hair.rotation.x = -0.06;
    hair.castShadow = true;
    headGroup.add(hair);

    for (const x of [-0.08, 0.08]) {
      const eye = new THREE.Mesh(eyeGeometry, eyeMaterial);
      // 眼睛略低于发际线，俯视时才不会被半球头发挡住
      eye.position.set(x, -0.055, 0.222);
      headGroup.add(eye);
    }

    if (isXmas) addSantaHat(headGroup);

    return {
      group,
      shirt,
      pose,
      label: makeAvatarLabel(who, kind, offline, hostScreen),
    };
  }

  function disposeAvatar(handle: AvatarHandle): void {
    handle.group.removeFromParent();
    materials.delete(handle.shirt);
    handle.shirt.dispose();
  }

  function clearSeated(): void {
    if (seatedGroup) {
      seatedGroup.removeFromParent();
      seatedGroup = null;
    }
    for (const handle of seatedHandles) disposeAvatar(handle);
    seatedHandles = [];
    if (hostHandle) {
      disposeAvatar(hostHandle);
      hostHandle = null;
    }
  }

  function buildSeated(): void {
    clearSeated();
    seatedGroup = new THREE.Group();
    scene.add(seatedGroup);
    for (const spot of chairSpots) {
      const view = preview.seats[spot.seat];
      if (view?.role !== "player") continue;
      const isHost = preview.hostSeat >= 0 && spot.seat === preview.hostSeat;
      const handle = createAvatar(
        { name: view.name, avatar: view.avatar },
        "sit",
        isHost ? "host" : "player",
        !view.connected,
      );
      placeSeatedAvatar(handle, spot);
      seatedGroup.add(handle.group);
      seatedHandles.push(handle);
    }

    const hostSeatView = preview.hostSeat >= 0 ? preview.seats[preview.hostSeat] : undefined;
    if (hostSeatView?.role !== "player") {
      hostHandle = createAvatar(
        preview.host,
        "stand",
        "host",
        false,
        hostSeatView?.role === "screen",
      );
      hostHandle.group.position.set(HOST_SPOT.x, 0, HOST_SPOT.z);
      hostHandle.group.rotation.y = Math.PI / 2;
      seatedGroup.add(hostHandle.group);
    }
  }

  function seatSignature(value: RoomPreview): string {
    const seats = value.seats
      .map((seat) =>
        seat
          ? `${seat.seat}:${seat.role}:${seat.name}:${seat.avatar.text}:${seat.avatar.color}:${
              seat.connected ? 1 : 0
            }:${seat.id ?? ""}:${seat.ready ? 1 : 0}`
          : "-",
      )
      .join("|");
    return `${value.code}|${value.hostSeat}|${value.host.name}|${value.host.avatar.text}|${value.host.avatar.color}|${seats}`;
  }

  // ---------- 本地小人 ----------
  const localHandle = createAvatar(profile, "stand", "me");
  localHandle.group.position.set(ENTRY.x, 0, ENTRY.z);
  localHandle.group.rotation.y = Math.PI;
  scene.add(localHandle.group);

  const localSeatedHandle = isLobby ? createAvatar(profile, "sit", "me") : null;
  if (localSeatedHandle) {
    localSeatedHandle.group.visible = false;
    scene.add(localSeatedHandle.group);
  }

  const player: Point = { x: ENTRY.x, z: ENTRY.z };
  let target: Point | null = null;
  const joystick = { x: 0, y: 0 };
  const keys = new Set<string>();
  let yaw = Math.PI;
  let time = 0;
  let nearSeat: number | null = null;
  let sitting: SitState | null = null;
  let disposed = false;
  let localSeatedNow = false;
  let lobbyPairs: LobbyPair[] = [];
  let lobbyLocalInitialized = false;
  let lobbyWasMoving = false;
  let lobbyLocalRole: Role | null = null;
  let lobbyLocalSeat = -1;
  let lobbyLocalReady = false;
  let lastLobbySentAt = 0;
  let lastLobbySentX = Number.NaN;
  let lastLobbySentZ = Number.NaN;
  let lastLobbySentFacing = Number.NaN;

  // ---------- 大厅 ----------
  function lobbyLocalView(): RoomSeatView | null {
    if (!isLobby || !lobbyOptions) return null;
    return preview.seats.find((seat) => seat?.id === lobbyOptions.localId) ?? null;
  }

  function lobbySeatSpot(view: RoomSeatView | null): ChairSpot | null {
    if (view?.role !== "player") return null;
    return chairSpots.find((spot) => spot.seat === view.seat) ?? null;
  }

  function lobbyFallbackPosition(view: RoomSeatView | null): {
    x: number;
    z: number;
    seated: boolean;
  } {
    if (!view) return { x: HOST_SPOT.x, z: HOST_SPOT.z, seated: false };
    if (view.role === "screen") return { x: HOST_SPOT.x, z: HOST_SPOT.z, seated: false };
    const spot = lobbySeatSpot(view);
    if (!spot) return { x: ENTRY.x, z: ENTRY.z, seated: false };
    if (view.ready) {
      const center = seatCenter(spot);
      return { x: center.x, z: center.z, seated: true };
    }
    const stand = seatStand(spot);
    return { x: stand.x, z: stand.z, seated: false };
  }

  function lobbyPositionFor(
    view: RoomSeatView | null,
    useStored: boolean,
  ): { x: number; z: number; seated: boolean } {
    const fallback = lobbyFallbackPosition(view);
    const stored =
      useStored && view && typeof view.x === "number" && typeof view.z === "number"
        ? { x: view.x, z: view.z }
        : null;
    const x = stored?.x ?? fallback.x;
    const z = stored?.z ?? fallback.z;
    const spot = lobbySeatSpot(view);
    const seated = Boolean(view?.role === "player" && view.ready && spot && isNearSeat(x, z, spot));
    return { x, z, seated };
  }

  function placeLocalSeated(seated: boolean): void {
    localSeatedNow = seated;
    localHandle.group.visible = !seated;
    if (!localSeatedHandle) return;
    localSeatedHandle.group.visible = seated;
    if (!seated) return;
    const spot = lobbySeatSpot(lobbyLocalView());
    if (!spot) return;
    placeSeatedAvatar(localSeatedHandle, spot);
  }

  function sendLobbyPosition(force = false): void {
    if (!isLobby || !lobbyOptions) return;
    const now = performance.now();
    const x = Math.min(5.2, Math.max(-5.2, player.x));
    const z = Math.min(4.2, Math.max(-4.2, player.z));
    const facing = normalizeAngle(yaw);
    if (!force && now - lastLobbySentAt < LOBBY_SEND_INTERVAL_MS) return;
    if (
      !force &&
      Math.abs(x - lastLobbySentX) < LOBBY_SEND_EPSILON &&
      Math.abs(z - lastLobbySentZ) < LOBBY_SEND_EPSILON &&
      Math.abs(facing - lastLobbySentFacing) < 0.02
    ) {
      return;
    }
    lastLobbySentAt = now;
    lastLobbySentX = x;
    lastLobbySentZ = z;
    lastLobbySentFacing = facing;
    lobbyOptions.onMove(
      Math.round(x * 100) / 100,
      Math.round(z * 100) / 100,
      Math.round(facing * 100) / 100,
    );
  }

  function resetLobbyLocal(initial: boolean): void {
    if (!isLobby) return;
    const view = lobbyLocalView();
    const position = lobbyPositionFor(view, initial || !lobbyLocalInitialized);
    player.x = position.x;
    player.z = position.z;
    target = null;
    yaw = view?.facing ?? Math.PI;
    localHandle.group.position.set(player.x, 0, player.z);
    localHandle.group.rotation.y = yaw;
    placeLocalSeated(position.seated);
    lobbyLocalInitialized = true;
    lobbyLocalRole = view?.role ?? null;
    lobbyLocalSeat = view?.seat ?? -1;
    lobbyLocalReady = view?.ready === true;
    sendLobbyPosition(true);
  }

  function lobbyDefaultFor(view: RoomSeatView): Point {
    if (typeof view.x === "number" && typeof view.z === "number") {
      return { x: view.x, z: view.z };
    }
    if (view.role === "screen") return HOST_SPOT;
    const spot = lobbySeatSpot(view);
    if (!spot) return ENTRY;
    return view.ready ? seatCenter(spot) : seatStand(spot);
  }

  function clearLobbyAvatars(): void {
    for (const pair of lobbyPairs) {
      disposeAvatar(pair.standing);
      if (pair.seated) disposeAvatar(pair.seated);
    }
    lobbyPairs = [];
  }

  function buildLobbyAvatars(): void {
    clearLobbyAvatars();
    if (!isLobby) return;
    const localId = lobbyOptions?.localId;
    for (const view of preview.seats) {
      if (!view || view.role === "spectator") continue;
      if (view.id && view.id === localId) continue;
      const spot = lobbySeatSpot(view);
      const isHost = preview.hostSeat >= 0 && view.seat === preview.hostSeat;
      const hostScreen = view.role === "screen";
      const kind: AvatarKind = isHost ? "host" : "player";
      const who: LocalProfile = { name: view.name, avatar: view.avatar };
      const standing = createAvatar(who, "stand", kind, !view.connected, hostScreen);
      const seated =
        view.role === "player" && spot
          ? createAvatar(who, "sit", kind, !view.connected, hostScreen)
          : null;
      const position = lobbyDefaultFor(view);
      const facing = view.facing ?? Math.atan2(-position.x, -position.z);
      standing.group.position.set(position.x, 0, position.z);
      standing.group.rotation.y = facing;
      const seatedNow = Boolean(
        view.role === "player" && view.ready && spot && isNearSeat(position.x, position.z, spot),
      );
      standing.group.visible = !seatedNow;
      if (seated && spot) {
        placeSeatedAvatar(seated, spot);
        seated.group.visible = seatedNow;
      }
      scene.add(standing.group);
      if (seated) scene.add(seated.group);
      lobbyPairs.push({
        id: view.id ?? `seat-${view.seat}`,
        role: view.role,
        ready: view.ready === true,
        spot,
        standing,
        seated,
        x: position.x,
        z: position.z,
        facing,
        renderX: position.x,
        renderZ: position.z,
        renderFacing: facing,
        seatedNow,
      });
    }
  }

  function setLobbyMotion(motion: ReadonlyMap<string, LobbyMotion>): void {
    if (!isLobby) return;
    for (const pair of lobbyPairs) {
      const value = motion.get(pair.id);
      if (value) {
        pair.x = value.x;
        pair.z = value.z;
        pair.facing = value.facing;
      }
      const seatedNow = Boolean(
        pair.role === "player" && pair.ready && pair.spot && isNearSeat(pair.x, pair.z, pair.spot),
      );
      pair.seatedNow = seatedNow;
      pair.standing.group.visible = !seatedNow;
      if (pair.seated) pair.seated.group.visible = seatedNow;
    }
  }

  // ---------- 名字牌（2D 覆盖层，清晰文字） ----------
  function drawAvatarLabel(handle: AvatarHandle, offsetY: number): void {
    if (!labelCtx) return;
    const scale = labelScale;
    const position = handle.group.position;
    labelProjection.set(position.x, position.y + offsetY, position.z).project(camera);
    if (labelProjection.z < -1 || labelProjection.z > 1) return;

    const anchorX = (labelProjection.x * 0.5 + 0.5) * labelWidth;
    const anchorY = (-labelProjection.y * 0.5 + 0.5) * labelHeight;
    if (
      anchorX < -120 ||
      anchorX > labelWidth + 120 ||
      anchorY < -60 ||
      anchorY > labelHeight + 60
    ) {
      return;
    }

    const label = handle.label;
    let suffix = "";
    if (label.kind === "host") suffix += label.hostScreen ? " · 大屏" : " · 房主";
    if (label.kind === "me") suffix += "（你）";
    if (label.offline) suffix += " · 掉线";
    const fullText = `${label.name}${suffix}`;
    const nameFont = `700 ${12 * scale}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    labelCtx.font = nameFont;
    let text = fullText;
    while (text.length > 1 && labelCtx.measureText(text).width > 136 * scale) {
      text = text.slice(0, -1);
    }
    if (text !== fullText) text = `${text.slice(0, -1)}…`;

    const textWidth = labelCtx.measureText(text).width;
    const boxHeight = 24 * scale;
    const avatarSize = 16 * scale;
    const boxWidth = avatarSize + textWidth + 20 * scale;
    const boxX = Math.max(4, Math.min(labelWidth - boxWidth - 4, anchorX - boxWidth / 2));
    const boxY = Math.max(4, anchorY - boxHeight - 6 * scale);
    const boxRadius = 8 * scale;
    const borderColor = labelBorderColor(label);

    labelCtx.save();
    labelCtx.shadowColor = "rgba(92, 55, 42, 0.22)";
    labelCtx.shadowBlur = 8 * scale;
    labelCtx.shadowOffsetY = 3 * scale;
    labelCtx.fillStyle = label.offline ? "#f4efe7" : "#fff8e8";
    roundedRectPath(labelCtx, boxX, boxY, boxWidth, boxHeight, boxRadius);
    labelCtx.fill();
    labelCtx.restore();

    labelCtx.lineWidth = Math.max(1.5, 2 * scale);
    labelCtx.strokeStyle = borderColor;
    roundedRectPath(labelCtx, boxX, boxY, boxWidth, boxHeight, boxRadius);
    labelCtx.stroke();

    const avatarX = boxX + 4 * scale;
    const avatarY = boxY + (boxHeight - avatarSize) / 2;
    labelCtx.fillStyle = label.offline ? "#b9b3ad" : label.color;
    roundedRectPath(labelCtx, avatarX, avatarY, avatarSize, avatarSize, 5 * scale);
    labelCtx.fill();
    labelCtx.fillStyle = isLightColor(label.color) ? "#5b3a2e" : "#fff8e8";
    labelCtx.font = `800 ${10 * scale}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    labelCtx.textAlign = "center";
    labelCtx.textBaseline = "middle";
    labelCtx.fillText(
      [...label.avatarText].slice(0, 2).join(""),
      avatarX + avatarSize / 2,
      avatarY + avatarSize / 2 + 0.5 * scale,
    );

    labelCtx.fillStyle = label.offline ? "#8c8781" : "#5b3a2e";
    labelCtx.font = nameFont;
    labelCtx.textAlign = "left";
    labelCtx.fillText(text, avatarX + avatarSize + 6 * scale, boxY + boxHeight / 2 + 0.5);
    labelCtx.textAlign = "start";
    labelCtx.textBaseline = "alphabetic";
  }

  function drawLabels(): void {
    if (!labelCtx) return;
    labelCtx.save();
    labelCtx.setTransform(1, 0, 0, 1, 0, 0);
    labelCtx.clearRect(0, 0, labelCanvas.width, labelCanvas.height);
    labelCtx.restore();

    if (isLobby) {
      for (const pair of lobbyPairs) {
        const handle = pair.seatedNow && pair.seated ? pair.seated : pair.standing;
        drawAvatarLabel(handle, pair.seatedNow ? SIT_LABEL_Y : STAND_LABEL_Y);
      }
      const activeLocal = localSeatedNow && localSeatedHandle ? localSeatedHandle : localHandle;
      drawAvatarLabel(activeLocal, localSeatedNow ? SIT_LABEL_Y : STAND_LABEL_Y);
      return;
    }

    for (const handle of seatedHandles) drawAvatarLabel(handle, SIT_LABEL_Y);
    if (hostHandle) drawAvatarLabel(hostHandle, STAND_LABEL_Y);
    drawAvatarLabel(localHandle, STAND_LABEL_Y);
  }

  function setNearSeat(next: number | null): void {
    if (nearSeat === next) return;
    nearSeat = next;
    callbacks.onNearSeat(next);
  }

  function updateNearSeat(): void {
    if (isLobby || disabled || sitting) {
      setNearSeat(null);
      return;
    }
    const spot = nearestEmptyChair(player, chairSpots, NEAR_DISTANCE);
    setNearSeat(spot?.seat ?? null);
  }

  // ---------- 输入 ----------
  const raycaster = new THREE.Raycaster();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const pointerStart = { x: 0, y: 0, active: false };

  function clampPoint(point: Point): Point {
    return {
      x: Math.min(ROOM.maxX - 0.3, Math.max(ROOM.minX + 0.3, point.x)),
      z: Math.min(ROOM.maxZ - 0.3, Math.max(ROOM.minZ + 0.3, point.z)),
    };
  }

  function onPointerDown(event: PointerEvent): void {
    pointerStart.x = event.clientX;
    pointerStart.y = event.clientY;
    pointerStart.active = true;
  }

  function onPointerUp(event: PointerEvent): void {
    if (!pointerStart.active) return;
    pointerStart.active = false;
    if (Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 12) return;
    if (disabled || sitting) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(floorPlane, hit)) return;

    const spot = chairNearPoint({ x: hit.x, z: hit.z }, chairSpots);
    if (spot) {
      const view = preview.seats[spot.seat];
      if (spot.occupied && view) {
        callbacks.onSeatSelect(view);
        return;
      }
      target = { x: spot.standX, z: spot.standZ };
      joystick.x = 0;
      joystick.y = 0;
      return;
    }

    if (Math.hypot(hit.x, hit.z) < TABLE_RADIUS + 0.35) return;
    target = clampPoint({ x: hit.x, z: hit.z });
  }

  function onKeyDown(event: KeyboardEvent): void {
    const targetElement = event.target as HTMLElement | null;
    if (
      targetElement &&
      (targetElement.tagName === "INPUT" ||
        targetElement.tagName === "TEXTAREA" ||
        targetElement.tagName === "SELECT")
    ) {
      return;
    }
    if (disabled) return;
    if (MOVE_KEYS.has(event.code)) {
      event.preventDefault();
      keys.add(event.code);
      target = null;
    }
    if (
      !isLobby &&
      (event.code === "Space" || event.code === "Enter" || event.code === "KeyE") &&
      nearSeat !== null &&
      !sitting
    ) {
      event.preventDefault();
      sit();
    }
  }

  function onKeyUp(event: KeyboardEvent): void {
    keys.delete(event.code);
  }

  function onWindowBlur(): void {
    keys.clear();
  }

  function onLost(event: Event): void {
    event.preventDefault();
    if (!disposed) callbacks.onUnavailable("context-lost");
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("webglcontextlost", onLost);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onWindowBlur);

  // ---------- 坐下 / 站起 ----------
  function findSpot(seat?: number): ChairSpot | null {
    if (seat !== undefined) {
      const spot = chairSpots.find((item) => item.seat === seat && !item.occupied);
      return spot ?? null;
    }
    return nearestEmptyChair(player, chairSpots, 1.4);
  }

  function sit(seat?: number): void {
    if (isLobby || disabled || sitting) return;
    const spot = findSpot(seat);
    if (!spot) return;
    const stand = seatStand(spot);
    if (Math.hypot(player.x - stand.x, player.z - stand.z) > 1.05) {
      target = { x: stand.x, z: stand.z };
      return;
    }
    target = null;
    joystick.x = 0;
    joystick.y = 0;
    setNearSeat(null);
    sitting = {
      seat: spot.seat,
      mode: "sit",
      elapsed: 0,
      from: { ...player },
      to: seatCenter(spot),
      fromY: 0,
      toY: 0.3,
      requested: false,
    };
  }

  function standUp(): void {
    if (isLobby || !sitting) return;
    const spot = chairSpots.find((item) => item.seat === sitting?.seat);
    if (!spot) {
      sitting = null;
      return;
    }
    const stand = seatStand(spot);
    sitting = {
      seat: sitting.seat,
      mode: "stand",
      elapsed: 0,
      from: { ...player },
      to: { x: stand.x, z: stand.z },
      fromY: localHandle.group.position.y,
      toY: 0,
      requested: true,
    };
  }

  // ---------- 每帧 ----------
  function updateMovement(dt: number): { moved: boolean; direction: Point | null } {
    if (disabled) return { moved: false, direction: null };
    let inputX = joystick.x;
    let inputY = joystick.y;
    if (keys.has("KeyW") || keys.has("ArrowUp")) inputY += 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) inputY -= 1;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) inputX -= 1;
    if (keys.has("KeyD") || keys.has("ArrowRight")) inputX += 1;

    const inputLength = Math.hypot(inputX, inputY);
    if (inputLength > 0.08) {
      target = null;
      const nx = inputX / Math.max(1, inputLength);
      const ny = inputY / Math.max(1, inputLength);
      // 屏幕右 = 世界 (1,-1)，屏幕前 = 世界 (-1,-1)，与 45° 机位对齐
      const direction = {
        x: (nx * 1 + ny * -1) * Math.SQRT1_2,
        z: (nx * -1 + ny * -1) * Math.SQRT1_2,
      };
      const length = Math.hypot(direction.x, direction.z) || 1;
      const step = {
        x: (direction.x / length) * WALK_SPEED * dt,
        z: (direction.z / length) * WALK_SPEED * dt,
      };
      const next = resolveMovement(player, step, colliders);
      const moved = Math.hypot(next.x - player.x, next.z - player.z) > 0.0005;
      player.x = next.x;
      player.z = next.z;
      return { moved, direction: { x: direction.x, z: direction.z } };
    }

    if (inputLength > 0) {
      joystick.x = 0;
      joystick.y = 0;
    }

    if (target) {
      const dx = target.x - player.x;
      const dz = target.z - player.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.06) {
        target = null;
      } else {
        const stepLength = Math.min(length, WALK_SPEED * dt);
        const next = resolveMovement(
          player,
          { x: (dx / length) * stepLength, z: (dz / length) * stepLength },
          colliders,
        );
        const moved = Math.hypot(next.x - player.x, next.z - player.z);
        player.x = next.x;
        player.z = next.z;
        return { moved: moved > 0.0005, direction: { x: dx / length, z: dz / length } };
      }
    }

    return { moved: false, direction: null };
  }

  function updatePairs(dt: number): void {
    if (!isLobby) return;
    const blend = 1 - Math.exp(-12 * dt);
    for (const pair of lobbyPairs) {
      pair.renderX = lerp(pair.renderX, pair.x, blend);
      pair.renderZ = lerp(pair.renderZ, pair.z, blend);
      pair.renderFacing = lerpAngle(pair.renderFacing, pair.facing, blend);
      pair.standing.group.position.set(pair.renderX, 0, pair.renderZ);
      pair.standing.group.rotation.y = pair.renderFacing;
    }
  }

  function update(dt: number): void {
    time += dt;
    let localY = 0;
    let moving = false;
    let direction: Point | null = null;

    if (sitting) {
      sitting.elapsed += dt;
      const duration = sitting.mode === "sit" ? SIT_SECONDS : STAND_SECONDS;
      const progress = Math.min(1, sitting.elapsed / duration);
      const eased = ease(progress);
      player.x = lerp(sitting.from.x, sitting.to.x, eased);
      player.z = lerp(sitting.from.z, sitting.to.z, eased);
      localY = lerp(sitting.fromY, sitting.toY, eased);
      if (progress >= 1) {
        if (sitting.mode === "sit") {
          if (!sitting.requested) {
            sitting.requested = true;
            callbacks.onSitRequest(sitting.seat);
          }
        } else {
          sitting = null;
          updateNearSeat();
        }
      }
    } else {
      const movement = updateMovement(dt);
      moving = movement.moved;
      direction = movement.direction;
    }

    if (moving && direction) {
      yaw = lerpAngle(yaw, Math.atan2(direction.x, direction.z), Math.min(1, dt * 12));
    }

    if (sitting?.mode === "sit") {
      yaw = lerpAngle(yaw, Math.atan2(-player.x, -player.z), Math.min(1, dt * 8));
    }

    const bob = moving && !reducedMotion ? Math.abs(Math.sin(time * 9)) * 0.04 : 0;
    localHandle.group.position.set(player.x, localY + bob, player.z);
    localHandle.group.rotation.y = yaw;

    updatePairs(dt);

    if (!sitting) updateNearSeat();

    if (isLobby) {
      const view = lobbyLocalView();
      const spot = lobbySeatSpot(view);
      const seated = Boolean(
        view?.role === "player" &&
          view.ready &&
          spot &&
          !sitting &&
          !moving &&
          isNearSeat(player.x, player.z, spot),
      );
      if (seated !== localSeatedNow) placeLocalSeated(seated);
      localHandle.group.visible = !seated;
      if (localSeatedHandle) localSeatedHandle.group.visible = seated;
      if (moving) sendLobbyPosition();
      else if (lobbyWasMoving) sendLobbyPosition(true);
      lobbyWasMoving = moving;
    }

    for (const spot of chairSpots) {
      const highlight = highlights.get(spot.seat);
      if (!highlight) continue;
      const material = highlight.material;
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      const visible = !isLobby && !disabled && !spot.occupied;
      highlight.visible = visible;
      if (!visible) continue;
      const pulse = reducedMotion ? 0 : Math.sin(time * 3 + spot.seat) * 0.12;
      material.opacity = (nearSeat === spot.seat ? 0.95 : 0.4) + pulse;
      const scale = nearSeat === spot.seat ? 1.24 : 1;
      highlight.scale.set(scale, scale, 1);
    }

    if (!reducedMotion) {
      lampLight.intensity =
        lampBaseIntensity + Math.sin(time * 6.2) * 0.35 + Math.sin(time * 11.7) * 0.18;
      for (const balloon of balloons) {
        balloon.group.rotation.z = Math.sin(time * 0.8 + balloon.phase) * 0.06;
        balloon.group.rotation.x = Math.cos(time * 0.66 + balloon.phase) * 0.04;
      }
    }
  }

  let raf = 0;
  let lastFrame = performance.now();
  let lastRender = 0;

  function frame(now: number): void {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    if (document.visibilityState !== "visible") {
      lastFrame = now;
      return;
    }
    if (now - lastRender < RENDER_INTERVAL_MS) return;
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    lastRender = now;
    update(dt);
    renderer.render(scene, camera);
    drawLabels();
  }

  // ---------- 尺寸与相机 ----------
  function fitCamera(aspect: number): void {
    const safeAspect = Math.min(3, Math.max(0.45, aspect));
    const framed = cameraView(safeAspect);
    const halfFovY = THREE.MathUtils.degToRad(camera.fov) / 2;
    const halfFovX = Math.atan(Math.tan(halfFovY) * safeAspect);
    // 竖屏时横向视野更窄，需要按宽度把相机拉远，保证整张桌子在画面里
    const heightDistance = framed.height / (2 * Math.tan(halfFovY));
    const widthDistance = ROOM_SPAN / (2 * Math.tan(halfFovX));
    const distance = Math.max(BASE_CAMERA_DISTANCE, heightDistance, widthDistance);
    camera.position.copy(cameraTarget).addScaledVector(cameraDirection, distance);
    camera.lookAt(cameraTarget);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }

  function resize(): void {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    fitCamera(width / height);

    labelWidth = width;
    labelHeight = height;
    labelCanvas.width = Math.max(1, Math.round(width * dpr));
    labelCanvas.height = Math.max(1, Math.round(height * dpr));
    labelCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    labelScale = Math.max(0.78, Math.min(1.6, height / 460));
    // 后台标签页的 rAF 会被暂停；先渲染一帧，避免场景出现黑块
    update(0);
    renderer.render(scene, camera);
    drawLabels();
  }

  // ---------- 对外 ----------
  function setPreview(next: RoomPreview): void {
    const codeChanged = next.code !== preview.code;
    preview = next;
    if (codeChanged) {
      const screenMap = tvMaterial.map;
      const texture = createTvTexture(next.code);
      textures.add(texture);
      tvMaterial.map = texture;
      tvMaterial.needsUpdate = true;
      if (screenMap) {
        textures.delete(screenMap);
        screenMap.dispose();
      }
    }
    const signature = seatSignature(next);
    if (signature !== lastSeatSignature) {
      lastSeatSignature = signature;
      refreshChairLayout();
      if (isLobby) {
        buildLobbyAvatars();
        placeLocalSeated(localSeatedNow);
      } else {
        buildSeated();
      }
    }
    if (isLobby) {
      const local = lobbyLocalView();
      const role = local?.role ?? null;
      const seat = local?.seat ?? -1;
      const ready = local?.ready === true;
      if (
        !lobbyLocalInitialized ||
        role !== lobbyLocalRole ||
        seat !== lobbyLocalSeat ||
        ready !== lobbyLocalReady
      ) {
        resetLobbyLocal(!lobbyLocalInitialized);
      }
    }
  }

  function setProfile(next: LocalProfile): void {
    const label = makeAvatarLabel(next, "me", false);
    localHandle.shirt.color.set(next.avatar.color);
    localHandle.label = label;
    if (localSeatedHandle) {
      localSeatedHandle.shirt.color.set(next.avatar.color);
      localSeatedHandle.label = label;
    }
  }

  function setDisabled(next: boolean): void {
    disabled = next;
    if (disabled) {
      target = null;
      joystick.x = 0;
      joystick.y = 0;
      keys.clear();
      setNearSeat(null);
    }
  }

  function setJoystick(x: number, y: number): void {
    if (disabled) return;
    const length = Math.hypot(x, y);
    if (length > 1) {
      joystick.x = x / length;
      joystick.y = y / length;
    } else {
      joystick.x = x;
      joystick.y = y;
    }
    if (length > 0.1) target = null;
  }

  function dispose(): void {
    disposed = true;
    cancelAnimationFrame(raf);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("webglcontextlost", onLost);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onWindowBlur);
    disposeChairGroup();
    clearSeated();
    clearLobbyAvatars();
    disposeAvatar(localHandle);
    if (localSeatedHandle) disposeAvatar(localSeatedHandle);
    for (const mesh of instancedMeshes) mesh.dispose();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const texture of textures) texture.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  // ---------- 初始化 ----------
  refreshChairLayout();
  if (isLobby) {
    buildLobbyAvatars();
    resetLobbyLocal(true);
  } else {
    buildSeated();
  }
  lastSeatSignature = seatSignature(initialPreview);
  resize();
  raf = requestAnimationFrame(frame);

  return {
    resize,
    setPreview,
    setProfile,
    setDisabled,
    setJoystick,
    setLobbyMotion,
    sit,
    standUp,
    dispose,
  };
}
