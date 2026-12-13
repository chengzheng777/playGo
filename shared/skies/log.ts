/**
 * 键盘天空：输入日志编解码。
 *
 * 一局比赛里客户端按固定 120Hz 步进模拟，每个 tick 记录一个字节：
 * 低 4 位是方向，第 5 位是这一 tick 是否按下跳跃，第 6 位是减速。
 * 服务端拿到同一个字节序列重放，就能复算出完全相同的轨迹与用时。
 *
 * 这里的编码表同时被手机端（写）和服务端（读）使用，改之前先看 026 规格。
 */

/** 物理步长：与 simulation 内部细分一致 */
export const SKIES_STEP = 1 / 120;

/** 单局输入日志上限：120 秒（与服务端的单轮上限一致） */
export const SKIES_MAX_TICKS = 120 * 120;

/** 位标志 */
export const SKIES_BIT = {
  up: 1,
  down: 2,
  left: 4,
  right: 8,
  jump: 16,
  slow: 32,
} as const;

export interface SkiesTickInput {
  up: number;
  down: number;
  left: number;
  right: number;
  slow: boolean;
}

/** 一个 tick 的输入 → 日志字节 */
export function encodeTick(input: SkiesTickInput, jump: boolean): number {
  let byte = 0;
  if (input.up > 0) byte |= SKIES_BIT.up;
  if (input.down > 0) byte |= SKIES_BIT.down;
  if (input.left > 0) byte |= SKIES_BIT.left;
  if (input.right > 0) byte |= SKIES_BIT.right;
  if (input.slow) byte |= SKIES_BIT.slow;
  if (jump) byte |= SKIES_BIT.jump;
  return byte;
}

/** 日志字节 → 一个 tick 的输入 */
export function decodeTick(byte: number): { input: SkiesTickInput; jump: boolean } {
  return {
    input: {
      up: byte & SKIES_BIT.up ? 1 : 0,
      down: byte & SKIES_BIT.down ? 1 : 0,
      left: byte & SKIES_BIT.left ? 1 : 0,
      right: byte & SKIES_BIT.right ? 1 : 0,
      slow: (byte & SKIES_BIT.slow) !== 0,
    },
    jump: (byte & SKIES_BIT.jump) !== 0,
  };
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** 不依赖 btoa：浏览器和 Node 都能用 */
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += BASE64[a >> 2];
    out += BASE64[((a & 0x03) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? BASE64[((b & 0x0f) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? BASE64[c & 0x3f] : "=";
  }
  return out;
}

/** 宽松但安全的解码：非法字符或长度不对都返回 null */
export function fromBase64(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return null;
  const pad = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array((text.length / 4) * 3 - pad);
  let p = 0;
  for (let i = 0; i < text.length; i += 4) {
    const n = [
      BASE64.indexOf(text[i]),
      BASE64.indexOf(text[i + 1]),
      text[i + 2] === "=" ? 0 : BASE64.indexOf(text[i + 2]),
      text[i + 3] === "=" ? 0 : BASE64.indexOf(text[i + 3]),
    ];
    if (n.some((v) => v < 0)) return null;
    const chunk = (n[0] << 18) | (n[1] << 12) | (n[2] << 6) | n[3];
    if (p < bytes.length) bytes[p++] = (chunk >> 16) & 0xff;
    if (p < bytes.length) bytes[p++] = (chunk >> 8) & 0xff;
    if (p < bytes.length) bytes[p++] = chunk & 0xff;
  }
  return bytes;
}
