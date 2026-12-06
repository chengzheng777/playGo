import { describe, expect, it } from "vitest";
import { normalizeLook, phaseAt } from "../src/lib/look";

function at(hour: number, minute = 0): Date {
  return new Date(2026, 0, 1, hour, minute, 0);
}

describe("房间昼夜", () => {
  it("06:00–18:00 算白天", () => {
    expect(phaseAt(at(6))).toBe("day");
    expect(phaseAt(at(12))).toBe("day");
    expect(phaseAt(at(17, 59))).toBe("day");
  });

  it("其余时间算夜晚", () => {
    expect(phaseAt(at(5, 59))).toBe("night");
    expect(phaseAt(at(18))).toBe("night");
    expect(phaseAt(at(23, 30))).toBe("night");
    expect(phaseAt(at(0))).toBe("night");
  });
});

describe("外观偏好解析", () => {
  it("识别三套外观", () => {
    expect(normalizeLook("candy")).toBe("candy");
    expect(normalizeLook("xmas")).toBe("xmas");
    expect(normalizeLook("pixel")).toBe("pixel");
  });

  it("缺失或非法值回落到糖果", () => {
    expect(normalizeLook(null)).toBe("candy");
    expect(normalizeLook("")).toBe("candy");
    expect(normalizeLook("nope")).toBe("candy");
  });
});
