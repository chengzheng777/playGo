/**
 * 游戏目录：前后端共用。
 * 只描述「有哪些游戏、能不能玩、几个人能开」，具体规则在服务端 game 模块里。
 */

export type GameId =
  | "yiyu"
  | "color"
  | "draw"
  | "undercover"
  | "uno"
  | "relay"
  | "most-likely"
  | "two-truths"
  | "sync-tap"
  | "defuse"
  | "lockpick"
  | "werewolf"
  | "skies";

/** 上手难度：简单 = 一句话讲完；复杂 = 要先读规则/手册 */
export type GameDifficulty = "easy" | "hard";
export type GameMode = "versus" | "coop" | "mixed";

export interface GameMeta {
  id: GameId;
  name: string;
  tagline: string;
  /** 展示用的座位说明，不参与校验 */
  players: string;
  /** 开局校验用 */
  minPlayers: number;
  maxPlayers: number;
  difficulty: GameDifficulty;
  mode: GameMode;
  /** 规则简单但推理费脑（用来在目录里加一个「烧脑」标） */
  brainy?: boolean;
  emoji: string;
  accent: string;
  available: boolean;
}

const RAW_CATALOG: readonly GameMeta[] = [
  {
    id: "yiyu",
    name: "一愚惊人",
    tagline: "一人比划，全队猜词",
    players: "2–8 人 · 分队对抗",
    minPlayers: 2,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "versus",
    emoji: "🎭",
    accent: "#8b5cf6",
    available: true,
  },
  {
    id: "color",
    name: "拍颜色",
    tagline: "拍出最接近的颜色",
    players: "2–8 人 · 相机",
    minPlayers: 2,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "versus",
    emoji: "🎨",
    accent: "#fb7185",
    available: true,
  },
  {
    id: "draw",
    name: "你画我猜",
    tagline: "画得越烂，猜得越欢",
    players: "2–8 人 · 画板",
    minPlayers: 2,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "versus",
    emoji: "🖌️",
    accent: "#38bdf8",
    available: true,
  },
  {
    id: "undercover",
    name: "谁是卧底",
    tagline: "找出拿到不同词的那个人",
    players: "4–8 人",
    minPlayers: 4,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "versus",
    emoji: "🕵️",
    accent: "#fb7185",
    available: true,
  },
  {
    id: "uno",
    name: "一起 UNO",
    tagline: "经典卡牌，友谊终结者",
    players: "2–8 人",
    minPlayers: 2,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "versus",
    emoji: "🃏",
    accent: "#fbbf24",
    available: true,
  },
  {
    id: "most-likely",
    name: "谁最可能",
    tagline: "全桌匿名投票，看谁的票最多",
    players: "3–8 人 · 8 道题",
    minPlayers: 3,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "versus",
    emoji: "🙋",
    accent: "#3ee08f",
    available: true,
  },
  {
    id: "relay",
    name: "传画接龙",
    tagline: "写词、画出来、再猜，看它怎么跑偏",
    players: "4–8 人 · 画板",
    minPlayers: 4,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "versus",
    emoji: "🧵",
    accent: "#a78bfa",
    available: true,
  },
  {
    id: "two-truths",
    name: "两真一假",
    tagline: "两句真话一句谎，猜中加分",
    players: "3–8 人 · 打字",
    minPlayers: 3,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "mixed",
    emoji: "🤥",
    accent: "#38bdf8",
    available: true,
  },
  {
    id: "sync-tap",
    name: "同一秒",
    tagline: "全队一起按，差几毫秒就重来",
    players: "2–8 人 · 合作",
    minPlayers: 2,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "coop",
    emoji: "⏱️",
    accent: "#fbbf24",
    available: true,
  },
  {
    id: "defuse",
    name: "合作拆弹",
    tagline: "一个人拆，其他人查手册喊指令",
    players: "2–4 人 · 合作",
    minPlayers: 2,
    maxPlayers: 4,
    difficulty: "hard",
    mode: "coop",
    emoji: "💣",
    accent: "#ff7070",
    available: true,
  },
  {
    id: "lockpick",
    name: "协作开锁",
    tagline: "线索在各自手机上，拼出四位密码",
    players: "2–4 人 · 合作",
    minPlayers: 2,
    maxPlayers: 4,
    difficulty: "easy",
    mode: "coop",
    brainy: true,
    emoji: "🔐",
    accent: "#2dd4bf",
    available: true,
  },
  {
    id: "werewolf",
    name: "经典狼人杀",
    tagline: "天黑请闭眼，白天找出狼人",
    players: "6–12 人 · 多夜推理",
    minPlayers: 6,
    maxPlayers: 12,
    difficulty: "hard",
    mode: "versus",
    emoji: "🐺",
    accent: "#8b5cf6",
    available: true,
  },
  {
    id: "skies",
    name: "键盘天空",
    tagline: "在悬浮的键盘上狂奔，别掉下去",
    players: "1–8 人 · 手机 3D",
    minPlayers: 1,
    maxPlayers: 8,
    difficulty: "easy",
    mode: "versus",
    emoji: "⌨️",
    accent: "#7dd3fc",
    available: true,
  },
];

/** 已经做完、能在目录里开局游戏；没做完的会显示成「未开放」 */
const IMPLEMENTED = new Set<GameId>([
  "yiyu",
  "color",
  "draw",
  "uno",
  "most-likely",
  "sync-tap",
  "undercover",
  "two-truths",
  "relay",
  "defuse",
  "lockpick",
  "werewolf",
  "skies",
]);

export const GAME_CATALOG: readonly GameMeta[] = RAW_CATALOG.map((game) => ({
  ...game,
  available: IMPLEMENTED.has(game.id),
}));

export function getGameMeta(id: string): GameMeta | undefined {
  return GAME_CATALOG.find((game) => game.id === id);
}

export function isPlayableGame(id: string): boolean {
  const meta = getGameMeta(id);
  return meta?.available === true;
}

/** 开局人数校验；不满足时返回提示文案 */
export function checkPlayerCount(id: string, count: number): string | null {
  const meta = getGameMeta(id);
  if (!meta) return "没有这个游戏";
  if (count < meta.minPlayers) return `${meta.name} 至少需要 ${meta.minPlayers} 名参赛者`;
  if (count > meta.maxPlayers) return `${meta.name} 最多 ${meta.maxPlayers} 名参赛者`;
  return null;
}
