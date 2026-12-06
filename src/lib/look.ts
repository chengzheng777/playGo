import { useEffect, useState } from "react";

/** 房间外观：糖果 3D（默认）、糖果圣诞、像素房 */
export type Look = "candy" | "xmas" | "pixel";
/** 糖果主题的昼夜；按本机时间自动切换 */
export type Phase = "day" | "night";

const STORAGE_KEY = "playgo:look";
const listeners = new Set<() => void>();

const ORDER: Look[] = ["candy", "xmas", "pixel"];

/** 把存储里的字符串收敛成合法外观；非法或缺失时回落到默认糖果 */
export function normalizeLook(value: string | null): Look {
  return ORDER.find((item) => item === value) ?? "candy";
}

function readLook(): Look {
  if (typeof window === "undefined") return "candy";
  try {
    return normalizeLook(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return "candy";
  }
}

let current: Look = readLook();

export function getLook(): Look {
  return current;
}

export function setLook(next: Look): void {
  if (next === current) return;
  current = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* 隐私模式下忽略 */
  }
  for (const listener of listeners) listener();
}

export function toggleLook(): Look {
  const index = ORDER.indexOf(current);
  setLook(ORDER[(index + 1) % ORDER.length] ?? "candy");
  return current;
}

export function subscribeLook(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 06:00–18:00 算白天，其余算夜晚 */
export function phaseAt(date = new Date()): Phase {
  const hour = date.getHours();
  return hour >= 6 && hour < 18 ? "day" : "night";
}

export function useLook(): { look: Look; phase: Phase } {
  const [look, setLocalLook] = useState(current);
  const [phase, setPhase] = useState(() => phaseAt());

  useEffect(() => {
    const unsubscribe = subscribeLook(() => setLocalLook(current));
    const tick = () => setPhase(phaseAt());
    const timer = window.setInterval(tick, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return { look, phase };
}
