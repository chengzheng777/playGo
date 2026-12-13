import type { Avatar } from "../../shared/protocol";

/**
 * 电脑名字与头像：统一「电脑·」前缀，方便真人一眼区分。
 * 同名时按轮次追加序号，避免房间内重名。
 */
const BOT_BASES = ["小蓝", "小绿", "阿橙", "小紫", "阿黄", "小灰", "阿青", "小红"] as const;

const BOT_COLORS = [
  "#38bdf8",
  "#3ee08f",
  "#fbbf24",
  "#a78bfa",
  "#f472b6",
  "#94a3b8",
  "#2dd4bf",
  "#fb7185",
] as const;

export function nextBotIdentity(existingNames: Iterable<string>): {
  name: string;
  avatar: Avatar;
} {
  const used = new Set([...existingNames].map((name) => name.toLowerCase()));

  for (let round = 0; round < 50; round += 1) {
    for (let index = 0; index < BOT_BASES.length; index += 1) {
      const name =
        round === 0 ? `电脑·${BOT_BASES[index]}` : `电脑·${BOT_BASES[index]}${round + 1}`;
      if (used.has(name.toLowerCase())) continue;
      return {
        name,
        avatar: { text: "🤖", color: BOT_COLORS[index] },
      };
    }
  }

  return {
    name: `电脑·${Date.now().toString(36).slice(-4)}`,
    avatar: { text: "🤖", color: "#94a3b8" },
  };
}
