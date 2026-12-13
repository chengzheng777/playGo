import * as T from "three";
import { terrain } from "../../../shared/skies/course";

/**
 * 圣诞皮肤：不新增美术资源，全部在运行时生成。
 *
 * - 键帽换色（红/绿/金/雪白），按原关卡的三套世界色调做映射
 * - 下雪（Points，跟着相机走）
 * - 兔子的圣诞帽（锥体 + 绒边 + 绒球，挂在 Head 骨骼上）
 * - 一段《Jingle Bells》味道的配乐 + 铃铛层
 *
 * 真正的"新模型/新贴图"要用原作 Blender 工程重导出（studio/model.py），
 * 这里先用调色 + 程序化几何 + 程序化音效，效果见截图。
 */

/** 原配色 → 圣诞配色（键帽 hex，不带 #） */
const PALETTE: Record<string, string> = {
  // 世界一：森林（奶油/鼠尾草绿）
  f8f0cd: "f7fbff",
  "94bf89": "2f8f5b",
  "276344": "1b5e3c",
  "114739": "b3261e",
  e2e7bc: "f3e8c8",
  aed5a3: "3f9e63",
  cee39d: "e8b84b",
  // 世界二：巧克力大厅（可可/琥珀）
  ffe1ae: "f2d7a0",
  f3ad58: "e8b84b",
  dd7a37: "c0392b",
  "582d22": "7a1f1a",
  fedd8d: "f8e3b0",
  "85d6c7": "2f8f5b",
  f5c47d: "e0a13c",
  // 世界三：冰川（冰蓝）
  e3f8fc: "eaf6ff",
  b6caff: "9ec3e8",
 "98aaf4": "7d9fd6",
  "66447f": "3f5d7d",
  d9e6ff: "dcefff",
  "90e3e4": "7fd6c6",
  c8bafd: "b9c9f0",
};

/** 原始配色：切换皮肤时要能换回来 */
const original = new Map<object, string>();

/** 把整条赛道的键帽换成圣诞配色（只影响渲染，不影响物理） */
export function decorateKeys(): void {
  for (const row of terrain) {
    if (!row) continue;
    for (const key of row.keys) {
      if (!original.has(key)) original.set(key, key.hex);
      const next = PALETTE[key.hex];
      if (next) key.hex = next;
    }
  }
}

/** 关掉圣诞皮肤时还原 */
export function restoreKeys(): void {
  for (const [key, hex] of original) {
    (key as { hex: string }).hex = hex;
  }
}

/** 跟着相机走的雪 */
export function createSnow(scene: T.Scene) {
  const COUNT = 1200;
  const SPAN_X = 40;
  const SPAN_Y = 18;
  const SPAN_Z = 60;
  const positions = new Float32Array(COUNT * 3);
  const speed = new Float32Array(COUNT);
  for (let i = 0; i < COUNT; i += 1) {
    positions[i * 3] = (Math.random() - 0.5) * SPAN_X;
    positions[i * 3 + 1] = Math.random() * SPAN_Y;
    positions[i * 3 + 2] = -Math.random() * SPAN_Z;
    speed[i] = 0.35 + Math.random() * 0.75;
  }

  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
  const material = new T.PointsMaterial({
    color: 0xffffff,
    size: 0.1,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const points = new T.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 2;
  scene.add(points);

  let drift = 0;
  function update(p: { x: number; s: number }, dt: number): void {
    drift += dt;
    const baseZ = -p.s;
    const anchorX = p.x * 0.9;
    for (let i = 0; i < COUNT; i += 1) {
      const j = i * 3;
      positions[j + 1] -= speed[i] * dt * 1.6;
      positions[j] += Math.sin(drift * 1.3 + i * 0.7) * dt * 0.35;
      if (positions[j + 1] < -0.6) {
        positions[j + 1] = SPAN_Y * (0.85 + Math.random() * 0.15);
        positions[j] = anchorX + (Math.random() - 0.5) * SPAN_X;
        positions[j + 2] = baseZ - Math.random() * SPAN_Z;
        continue;
      }
      const depth = positions[j + 2] - baseZ;
      if (depth > 0 || depth < -SPAN_Z) {
        positions[j + 2] = baseZ - Math.random() * SPAN_Z;
        positions[j] = anchorX + (Math.random() - 0.5) * SPAN_X;
      }
      if (Math.abs(positions[j] - anchorX) > SPAN_X * 0.6) {
        positions[j] = anchorX + (Math.random() - 0.5) * SPAN_X;
      }
    }
    geometry.attributes.position.needsUpdate = true;
  }

  return { update };
}

/** 圣诞帽：给兔子 Head 骨骼挂一顶 */
export function santaHat(width: number): T.Group {
  const group = new T.Group();
  // 场景里没有任何灯光（原作所有材质都是自发光着色器），所以帽子必须用无光照材质，否则是黑的
  const red = new T.MeshBasicMaterial({ color: 0xd32f2f });
  const white = new T.MeshBasicMaterial({ color: 0xf7f4ee });

  const cone = new T.Mesh(new T.ConeGeometry(width * 0.5, width * 0.92, 16), red);
  cone.position.y = width * 0.26;
  cone.rotation.z = -0.14;
  cone.rotation.x = -0.1;
  group.add(cone);

  const brim = new T.Mesh(new T.TorusGeometry(width * 0.52, width * 0.1, 8, 20), white);
  brim.rotation.x = Math.PI / 2;
  group.add(brim);

  const pom = new T.Mesh(new T.SphereGeometry(width * 0.14, 10, 8), white);
  pom.position.set(-width * 0.14, width * 0.7, 0.02);
  group.add(pom);

  return group;
}

/** 16 小节：《Jingle Bells》主旋律 + 简单的 I–IV–V 和声 */
export const xmasScore: number[][] = [
  [36, 48, 52, 55, 60, 64, 64, 64, 64, 64, 64],
  [36, 48, 52, 55, 60, 64, 64, 67, 60, 62, 64],
  [41, 53, 57, 60, 65, 65, 65, 65, 65, 65, 64],
  [43, 55, 59, 62, 67, 64, 62, 62, 64, 62, 67],
  [36, 48, 52, 55, 60, 64, 64, 64, 64, 64, 64],
  [36, 48, 52, 55, 60, 64, 64, 67, 60, 62, 64],
  [41, 53, 57, 60, 65, 65, 65, 65, 65, 65, 64],
  [43, 55, 59, 62, 67, 64, 62, 62, 64, 62, 67],
  [36, 48, 52, 55, 60, 67, 67, 67, 67, 67, 67],
  [36, 48, 52, 55, 60, 67, 67, 67, 67, 67, 67],
  [41, 53, 57, 60, 65, 64, 65, 67, 69, 67, 64],
  [43, 55, 59, 62, 67, 60, 60, 60, 62, 64, 62],
  [36, 48, 52, 55, 60, 64, 64, 64, 64, 64, 64],
  [36, 48, 52, 55, 60, 64, 64, 67, 60, 62, 64],
  [41, 53, 57, 60, 65, 65, 65, 65, 65, 65, 64],
  [43, 55, 59, 62, 67, 64, 62, 62, 64, 62, 60],
];
