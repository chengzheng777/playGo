import { describe, expect, it } from "vitest";
import { DRAW_WORDS } from "../server/games/draw-words";
import { UNDERCOVER_PAIRS } from "../server/games/undercover-words";
import { WORDS } from "../server/games/words";

const HOT_WORDS = [
  "手搓",
  "夯爆了",
  "烧心",
  "老己",
  "大结果",
  "纯过日子",
  "不吃压力",
  "严肃品鉴",
  "幸福者退让",
  "奥德赛时期",
  "懂你意思",
  "电子爸妈",
  "跨年烟花",
  "年终总结",
  "年度妆容",
  "捏捏乐",
  "表情包",
  "小黄豆",
  "推币机",
  "赶海",
  "水墨画",
  "奥特曼",
  "宇航员",
  "空间站",
  "春晚",
  "做题王",
  "哈尔滨",
  "王者荣耀",
] as const;

const HOT_DRAW_WORDS = [
  "捏捏乐",
  "烟花",
  "表情包",
  "小黄豆",
  "宇航员",
  "空间站",
  "推币机",
  "水墨画",
  "赶海",
  "奥特曼",
  "冰雕",
  "做题王",
] as const;

const HOT_UNDERCOVER_PAIRS = [
  ["手搓", "手绘"],
  ["夯爆了", "燃爆了"],
  ["捏捏乐", "解压球"],
  ["推币机", "抓娃娃机"],
  ["水墨画", "水彩画"],
  ["宇航员", "飞行员"],
  ["空间站", "太空舱"],
  ["奥特曼", "变形金刚"],
  ["春晚", "跨年晚会"],
  ["年终总结", "年度报告"],
  ["跨年夜", "平安夜"],
  ["赶海", "钓鱼"],
  ["电子爸妈", "电子宠物"],
  ["王者荣耀", "和平精英"],
  ["冰雕", "雪雕"],
  ["严肃品鉴", "随便尝尝"],
] as const;

function expectCleanBank(words: readonly string[], min: number, max: number): void {
  expect(new Set(words).size).toBe(words.length);
  for (const word of words) {
    expect(word).toBe(word.trim());
    expect(word.length).toBeGreaterThan(0);
    const length = [...word].length;
    expect(length).toBeGreaterThanOrEqual(min);
    expect(length).toBeLessThanOrEqual(max);
  }
}

describe("内置词库", () => {
  it("一愚惊人 144 个、你画我猜 85 个，无重复、无空白、字数合规", () => {
    expect(WORDS).toHaveLength(144);
    expect(DRAW_WORDS).toHaveLength(85);
    expectCleanBank(WORDS, 2, 5);
    expectCleanBank(DRAW_WORDS, 1, 3);
  });

  it("谁是卧底 78 对：两词不同、词不跨对重复、词对不重复、每词 1–4 字", () => {
    expect(UNDERCOVER_PAIRS).toHaveLength(78);
    const seenWords = new Set<string>();
    const seenPairs = new Set<string>();
    for (const [a, b] of UNDERCOVER_PAIRS) {
      expect(a).not.toBe(b);
      for (const word of [a, b]) {
        expect(word).toBe(word.trim());
        const length = [...word].length;
        expect(length).toBeGreaterThanOrEqual(1);
        expect(length).toBeLessThanOrEqual(4);
        expect(seenWords.has(word)).toBe(false);
        seenWords.add(word);
      }
      const key = [a, b].sort().join("\u0000");
      expect(seenPairs.has(key)).toBe(false);
      seenPairs.add(key);
    }
  });

  it("2026 年末热点词已加入三个词库", () => {
    expect(WORDS).toEqual(expect.arrayContaining([...HOT_WORDS]));
    expect(DRAW_WORDS).toEqual(expect.arrayContaining([...HOT_DRAW_WORDS]));
    for (const pair of HOT_UNDERCOVER_PAIRS) {
      expect(UNDERCOVER_PAIRS).toContainEqual(pair);
    }
  });

  it("原有词条保留", () => {
    expect(WORDS).toEqual(expect.arrayContaining(["长颈鹿", "火锅", "加油站", "骑虎难下"]));
    expect(DRAW_WORDS).toEqual(expect.arrayContaining(["太阳", "冰淇淋", "打伞"]));
    expect(UNDERCOVER_PAIRS).toContainEqual(["豆浆", "牛奶"]);
    expect(UNDERCOVER_PAIRS).toContainEqual(["洗发水", "沐浴露"]);
  });
});
