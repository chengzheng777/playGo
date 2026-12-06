/**
 * 把 mockups/*.html 渲染成 PNG（评审用，不进构建产物）。
 *   node mockups/build.mjs            # 全部
 *   node mockups/build.mjs 014 018    # 指定编号
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME =
  process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const dir = path.resolve("mockups");
const out = path.join(dir, "out");
const profile = path.join(os.tmpdir(), "playgo-mockup-chrome");

fs.mkdirSync(out, { recursive: true });

const filter = process.argv.slice(2);
const files = fs
  .readdirSync(dir)
  .filter((f) => /^\d{3}-.*\.html$/.test(f))
  .filter((f) => filter.length === 0 || filter.some((k) => f.startsWith(k)))
  .sort();

if (files.length === 0) {
  console.error("没有匹配的 mockup");
  process.exit(1);
}

for (const file of files) {
  const name = file.replace(/\.html$/, "");
  const png = path.join(out, `${name}.png`);
  const result = spawnSync(
    CHROME,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-breakpad",
      "--disable-crash-reporter",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${profile}`,
      "--force-device-scale-factor=2",
      "--window-size=1600,800",
      "--virtual-time-budget=1500",
      `--screenshot=${png}`,
      `file:///${path.join(dir, file).replace(/\\/g, "/")}`,
    ],
    { stdio: "inherit" },
  );
  if (result.status !== 0 || !fs.existsSync(png)) {
    console.error(`失败：${file}`);
    process.exit(1);
  }
  console.log(`ok  ${path.relative(process.cwd(), png)}`);
}
