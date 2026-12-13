import fs from "node:fs";
import path from "node:path";

/**
 * 本地配置：只读取仓库根目录的 .env / .env.local。
 * 已存在的进程环境变量优先，文件里只补空缺；.env.local 覆盖 .env。
 */
export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;

    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

export function loadLocalEnv(root: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const merged: Record<string, string> = {};
  for (const name of [".env", ".env.local"]) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    try {
      Object.assign(merged, parseEnvFile(fs.readFileSync(file, "utf8")));
    } catch {
      // 读不到就忽略，环境变量仍然可用
    }
  }

  const applied: string[] = [];
  for (const [key, value] of Object.entries(merged)) {
    if (env[key] !== undefined) continue;
    env[key] = value;
    applied.push(key);
  }
  return applied;
}
