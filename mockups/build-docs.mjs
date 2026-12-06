/**
 * 把 mockups/*.html 渲染成文档配图（1x，1600×800），输出到 docs/games/img/。
 * 与 build.mjs 的区别：这里只出「玩家向文档」要用的 7 张，尺寸小、可入库。
 *
 *   node mockups/build-docs.mjs
 *   node mockups/build-docs.mjs 014
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME =
  process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const dir = path.resolve("mockups");
const out = path.resolve("docs/games/img");
const profile = path.join(os.tmpdir(), "playgo-mockup-chrome");

fs.mkdirSync(out, { recursive: true });

const WANTED = [
  "002",
  "003",
  "004",
  "005",
  "014",
  "015",
  "016",
  "017",
  "018",
  "019",
  "020",
  "021",
  "022",
];
const filter = process.argv.slice(2);
const files = fs
  .readdirSync(dir)
  .filter((file) => /^\d{3}-.*\.html$/.test(file))
  .filter((file) => WANTED.some((prefix) => file.startsWith(prefix)))
  .filter((file) => filter.length === 0 || filter.some((key) => file.startsWith(key)))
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
      "--force-device-scale-factor=1",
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
