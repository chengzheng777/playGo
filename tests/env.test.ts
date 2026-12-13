import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLocalEnv, parseEnvFile } from "../server/env";

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "playgo-env-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("本地 .env 配置", () => {
  it("解析注释、空行、引号和 export 前缀", () => {
    const values = parseEnvFile(`
# 注释
FOO=bar
export BAZ="hello world"
QUOTED='single'
EMPTY=
BAD LINE
NO_EQUALS
`);

    expect(values).toEqual({
      FOO: "bar",
      BAZ: "hello world",
      QUOTED: "single",
      EMPTY: "",
    });
  });

  it(".env.local 覆盖 .env，但进程环境变量优先", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, ".env"), "FOO=from-env\nONLY_ENV=1\n");
    fs.writeFileSync(path.join(dir, ".env.local"), "FOO=from-local\nONLY_LOCAL=2\n");

    const env: NodeJS.ProcessEnv = { FOO: "from-process" };
    const applied = loadLocalEnv(dir, env);

    expect(env.FOO).toBe("from-process");
    expect(env.ONLY_ENV).toBe("1");
    expect(env.ONLY_LOCAL).toBe("2");
    expect(applied).not.toContain("FOO");
  });

  it("没有文件或文件不可读时不影响现有环境", () => {
    const dir = tempDir();
    const env: NodeJS.ProcessEnv = { KEEP: "1" };
    expect(loadLocalEnv(dir, env)).toEqual([]);
    expect(env.KEEP).toBe("1");
  });
});
