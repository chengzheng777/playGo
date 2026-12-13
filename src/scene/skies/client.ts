import { sound } from "./audio";
import { load, mobile } from "./load";
import { view } from "./view";

/**
 * 键盘天空渲染层的入口（M0+）。
 *
 * 渲染代码是从原作者仓库（MIT）原样搬过来的 `src/scene/skies/*`，这里只做：
 * - 资源清单加载（/skies/art.json，场景 4.6MB / 手机 2.3MB + 贴图 + 音频）
 * - 字体等待（键帽字母用的是 Dm Sans，没加载完会退化成系统字体）
 * - 音频实例与生命周期
 */

export interface SkiesArtManifest {
  web: boolean;
  mesh: string;
  pcm: string;
  maps: Record<string, string>;
  mobile: { mesh: string; maps: Record<string, string> };
  bank: Record<string, [number, number, number]>;
  foley: Record<string, [number, number]>;
}

export interface SkiesScene {
  /** 与原版 main.js 完全一致的绘制调用 */
  draw(
    p: unknown,
    t: number,
    dt: number,
    save: unknown,
    reset: boolean,
    rival?: unknown,
    crowd?: unknown[],
  ): void;
  resize(): void;
  /** 大屏自由视角：环绕当前跟拍对象；传 null 回到默认跟拍相机 */
  setOrbit(next: { yaw: number; pitch: number; dist: number } | null): void;
  dispose(): void;
  readonly resized: boolean;
  audio: ReturnType<typeof sound>;
  mobile: boolean;
}

let pending: Promise<void> | null = null;

/** 只在 session 里加载一次：场景、贴图、字体 */
export function loadSkiesAssets(): Promise<void> {
  if (!pending) {
    pending = (async () => {
      const response = await fetch("/skies/art.json");
      if (!response.ok) throw new Error("键盘天空资源清单加载失败");
      const art = (await response.json()) as SkiesArtManifest;
      await load(art);
      try {
        await document.fonts.load('565 99px "Dm"');
      } catch {
        /* 字体没加载上也还能玩，只是键帽字母会换字体 */
      }
    })();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}

export async function createSkiesScene(
  canvas: HTMLCanvasElement,
  save: unknown,
  options: { xmas?: boolean } = {},
): Promise<SkiesScene> {
  await loadSkiesAssets();
  const scene = await view(canvas, { xmas: Boolean(options.xmas) });
  return {
    draw: scene.draw,
    resize: scene.resize,
    setOrbit: scene.setOrbit,
    dispose: scene.dispose,
    get resized() {
      return scene.resized;
    },
    audio: sound(save, Boolean(options.xmas)),
    mobile,
  };
}
