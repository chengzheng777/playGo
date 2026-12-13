import * as THREE from "three";
import { stageSize, starts, terrain } from "../../shared/skies/course";

/**
 * 键盘天空的手机端 3D 视角（M0 版）。
 *
 * 这一版是**灰盒**：键帽用方块、兔子用胶囊，只验证「每台手机各自渲染自己的相机」
 * 这条链路能不能跑通。正式美术等拿到授权或重做资产后再接。
 */

export interface SkiesRenderInput {
  stage: number;
  x: number;
  y: number;
  /** 本关内相对距离，与 simulation 的 p.s 一致（绝对行号） */
  s: number;
  speed: number;
  time: number;
}

export interface SkiesScene {
  resize(width: number, height: number): void;
  render(input: SkiesRenderInput): void;
  dispose(): void;
}

const AHEAD = 34;
const BEHIND = 6;
const CAPACITY = 1200;

export function createSkiesScene(canvas: HTMLCanvasElement): SkiesScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#0d2b26");
  scene.fog = new THREE.Fog("#0d2b26", 22, 46);

  const camera = new THREE.PerspectiveCamera(51, 1, 0.1, 160);
  camera.rotation.order = "YXZ";

  scene.add(new THREE.HemisphereLight(0xdff6ff, 0x1d3330, 1.35));
  const sun = new THREE.DirectionalLight(0xfff0c6, 1.7);
  sun.position.set(-5, 11, 7);
  scene.add(sun);

  const caps = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshLambertMaterial(),
    CAPACITY,
  );
  caps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  caps.frustumCulled = false;
  scene.add(caps);

  // 兔子：胶囊身体 + 球头 + 两只耳朵 + 围巾
  const rabbit = new THREE.Group();
  const fur = new THREE.MeshLambertMaterial({ color: 0xf6f1e6 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.3, 3, 10), fur);
  body.position.y = 0.42;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 12), fur);
  head.position.set(0, 0.78, 0.02);
  const earL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.34, 0.09), fur);
  earL.position.set(-0.09, 1.0, 0);
  earL.rotation.z = 0.18;
  const earR = earL.clone();
  earR.position.x = 0.09;
  earR.rotation.z = -0.18;
  const scarf = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.09, 0.3),
    new THREE.MeshLambertMaterial({ color: 0xe4632d }),
  );
  scarf.position.set(0, 0.6, 0.02);
  const eyeGeo = new THREE.SphereGeometry(0.026, 8, 8);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x22262b });
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
  eyeL.position.set(-0.07, 0.8, 0.17);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
  eyeR.position.set(0.07, 0.8, 0.17);
  rabbit.add(body, head, earL, earR, scarf, eyeL, eyeR);
  scene.add(rabbit);

  // 终点拱门（每关一个，位置固定）
  const arch = new THREE.Mesh(
    new THREE.TorusGeometry(2.4, 0.12, 8, 28, Math.PI),
    new THREE.MeshLambertMaterial({ color: 0xffd479 }),
  );
  arch.rotation.x = 0;
  scene.add(arch);

  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const scale = new THREE.Vector3();
  const position = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  function resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function render(input: SkiesRenderInput): void {
    const base = Math.round(input.s);
    let count = 0;
    for (let row = base - BEHIND; row <= base + AHEAD && count < CAPACITY; row += 1) {
      const line = terrain[row];
      if (!line || line.skip) continue;
      for (const key of line.keys) {
        if (count >= CAPACITY) break;
        position.set(key.x, -0.13, -key.s);
        scale.set(key.width * 0.92, 0.26, 0.9);
        matrix.compose(position, quat, scale);
        caps.setMatrixAt(count, matrix);
        color.setHex(Number.parseInt(key.hex, 16));
        caps.setColorAt(count, color);
        count += 1;
      }
    }
    caps.count = count;
    caps.instanceMatrix.needsUpdate = true;
    if (caps.instanceColor) caps.instanceColor.needsUpdate = true;

    const endZ = -(starts[input.stage] + stageSize[input.stage]);
    arch.position.set(0, 0.1, endZ);
    arch.visible = endZ < -input.s + 40;

    rabbit.position.set(input.x, input.y, -input.s);

    const lift = Math.min(input.y, 1.45) * 0.35;
    camera.position.set(input.x * 0.94, 2.42 + lift, -input.s + 4.9);
    camera.rotation.set(-0.218, 0, 0);
    camera.fov = 51 + Math.min(8, Math.max(0, input.speed) * 0.66);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  function dispose(): void {
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose();
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          material.dispose();
        }
      }
    });
    renderer.dispose();
  }

  return { resize, render, dispose };
}
