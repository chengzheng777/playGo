import type { UnoAction, UnoCard, UnoColor, UnoView } from "../../shared/protocol";

const COLORS: UnoColor[] = ["red", "yellow", "green", "blue"];

const KIND_PRIORITY: Record<UnoCard["kind"], number> = {
  draw2: 4,
  skip: 3,
  reverse: 2,
  number: 1,
  wild: 0,
  wild4: 0,
};

function nextPlayerHandCount(view: UnoView, botId: string): number {
  const count = view.players.length;
  const me = view.players.findIndex((player) => player.id === botId);
  if (me < 0 || count === 0) return 99;
  const next = (me + view.direction + count) % count;
  return view.players[next]?.handCount ?? 99;
}

/** 万能牌声明手牌里最多的颜色；并列时优先当前颜色 */
function bestColor(hand: UnoCard[], fallback: UnoColor): UnoColor {
  const counts = new Map<UnoColor, number>();
  for (const card of hand) {
    if (card.color === "wild") continue;
    counts.set(card.color, (counts.get(card.color) ?? 0) + 1);
  }
  let best = fallback;
  let bestCount = counts.get(fallback) ?? 0;
  for (const color of COLORS) {
    const value = counts.get(color) ?? 0;
    if (value > bestCount) {
      best = color;
      bestCount = value;
    }
  }
  return best;
}

function chooseCard(view: UnoView, hand: UnoCard[], nextCount: number): UnoCard {
  const nonWild = hand.filter((card) => card.color !== "wild");

  if (nonWild.length > 0) {
    return [...nonWild].sort((a, b) => {
      if (nextCount <= 2) {
        const priority = KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind];
        if (priority !== 0) return priority;
      } else if (a.kind === "number" && b.kind !== "number") {
        return -1;
      } else if (a.kind !== "number" && b.kind === "number") {
        return 1;
      }

      const aColor = a.color === view.currentColor ? 0 : 1;
      const bColor = b.color === view.currentColor ? 0 : 1;
      return aColor - bColor;
    })[0];
  }

  const wild4 = hand.find((card) => card.kind === "wild4");
  const wild = hand.find((card) => card.kind === "wild");
  return (nextCount <= 2 ? (wild4 ?? wild) : (wild ?? wild4)) as UnoCard;
}

/** UNO 电脑：只使用自己的视图和合理策略，不做记牌 */
export function decideUno(view: UnoView, botId: string): UnoAction | null {
  if (view.phase !== "turn" || view.turnPlayerId !== botId) return null;

  const playable = new Set(view.playableIds);
  const legal = view.hand.filter((card) => playable.has(card.id));

  if (legal.length === 0) {
    return view.mustDraw ? { type: "pass" } : { type: "draw" };
  }

  const card = chooseCard(view, legal, nextPlayerHandCount(view, botId));
  if (card.color === "wild") {
    return { type: "play", cardId: card.id, color: bestColor(view.hand, view.currentColor) };
  }
  return { type: "play", cardId: card.id };
}
