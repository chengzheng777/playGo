import {
  WEREWOLF_ALL_LINES,
  WEREWOLF_SEAT_LINES,
  type WerewolfLine,
  werewolfLineAudio,
} from "../../shared/werewolf-lines";

/**
 * 狼人杀系统主持语音：只负责「把预生成好的 mp3 播出来」。
 *
 * - 音频在 `public/voice/werewolf/`，由 `scripts/tts/build-werewolf-voice.mjs` 生成；
 * - 只有大屏应该播放（手机各自出声会变成 8 台设备同时念）；
 * - 播放失败不阻塞游戏：调用方拿到 rejected promise 后继续走状态机即可。
 */

const cache = new Map<string, HTMLAudioElement>();

function lineById(id: string): WerewolfLine | undefined {
  return WEREWOLF_ALL_LINES.find((line) => line.id === id);
}

function audioFor(id: string): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  const existing = cache.get(id);
  if (existing) return existing;
  if (!lineById(id)) return null;
  const audio = new Audio(werewolfLineAudio(id));
  audio.preload = "auto";
  cache.set(id, audio);
  return audio;
}

/** 预加载常用台词；大屏进入房间时调一次即可 */
export function preloadWerewolfVoice(ids?: string[]): void {
  const list = ids ?? WEREWOLF_ALL_LINES.map((line) => line.id);
  for (const id of list) audioFor(id);
}

/** 播一条，返回播放结束（或失败）的 promise */
export function playWerewolfLine(id: string, volume = 1): Promise<void> {
  const audio = audioFor(id);
  if (!audio) return Promise.reject(new Error(`unknown line: ${id}`));
  audio.volume = Math.max(0, Math.min(1, volume));
  audio.currentTime = 0;
  return audio.play().then(() => waitEnded(audio));
}

/** 按顺序拼接播放，例如「昨晚，」+「3 号」+「玩家出局。」 */
export async function playWerewolfSequence(ids: string[], volume = 1): Promise<void> {
  for (const id of ids) {
    await playWerewolfLine(id, volume);
  }
}

/** 天亮死讯：昨晚，<座位>玩家出局。可以串多个座位 */
export function deathLine(seat: number): string[] {
  return ["dawn-dead", seatLineId(seat), "seat-out"];
}

/** 投票放逐：<座位>玩家被放逐。 */
export function voteOutLine(seat: number): string[] {
  return [seatLineId(seat), "vote-out"];
}

export function seatLineId(seat: number): string {
  const index = Math.max(1, Math.min(WEREWOLF_SEAT_LINES.length, seat));
  return `seat-${index}`;
}

export function stopWerewolfVoice(): void {
  for (const audio of cache.values()) {
    audio.pause();
    audio.currentTime = 0;
  }
}

function waitEnded(audio: HTMLAudioElement): Promise<void> {
  return new Promise((resolve) => {
    if (audio.ended) {
      resolve();
      return;
    }
    const done = () => {
      audio.removeEventListener("ended", done);
      audio.removeEventListener("error", done);
      resolve();
    };
    audio.addEventListener("ended", done);
    audio.addEventListener("error", done);
  });
}
