/**
 * 生成狼人杀系统主持语音（预生成，不入运行时）。
 *
 *   pip install edge-tts          # 只需要生成时用
 *   node --import tsx scripts/tts/build-werewolf-voice.mjs
 *   node --import tsx scripts/tts/build-werewolf-voice.mjs --force
 *   node --import tsx scripts/tts/build-werewolf-voice.mjs --only dawn
 *
 * 输出：public/voice/werewolf/<id>.mp3 + manifest.json（含文本与体积，便于增量更新）
 *
 * 说明：edge-tts 走微软的在线语音，生成的音频已经入库，运行时不依赖它。
 * 如果要换成完全本地的 Kokoro / Piper，只需要把这里的 `synthesize` 换掉，输出目录不变。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  WEREWOLF_ALL_LINES,
  WEREWOLF_DEFAULT_RATE,
  WEREWOLF_VOICE,
} from "../../shared/werewolf-lines.ts";

const force = process.argv.includes("--force");
const onlyIndex = process.argv.indexOf("--only");
const only = onlyIndex >= 0 ? process.argv[onlyIndex + 1] : null;
const python = process.env.PYTHON ?? "python";

const outDir = path.resolve("public/voice/werewolf");
const manifestPath = path.join(outDir, "manifest.json");
fs.mkdirSync(outDir, { recursive: true });

const previous = fs.existsSync(manifestPath)
  ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
  : { lines: [] };
const previousText = new Map((previous.lines ?? []).map((line) => [line.id, line.text]));

function synthesize(text, rate, file) {
  const result = spawnSync(
    python,
    [
      "-m",
      "edge_tts",
      "--voice",
      WEREWOLF_VOICE,
      `--rate=${rate}`,
      "--text",
      text,
      "--write-media",
      file,
    ],
    { stdio: "inherit" },
  );
  return result.status === 0 && fs.existsSync(file) && fs.statSync(file).size > 0;
}

const lines = [];
let made = 0;
let skipped = 0;

for (const line of WEREWOLF_ALL_LINES) {
  if (only && !line.id.startsWith(only)) continue;
  const file = path.join(outDir, `${line.id}.mp3`);
  const rate = line.rate ?? WEREWOLF_DEFAULT_RATE;
  const upToDate = !force && fs.existsSync(file) && previousText.get(line.id) === line.text;

  if (upToDate) {
    skipped += 1;
  } else {
    process.stdout.write(`tts  ${line.id}  ${line.text}\n`);
    if (!synthesize(line.text, rate, file)) {
      console.error(`失败：${line.id}`);
      process.exit(1);
    }
    made += 1;
  }

  lines.push({
    id: line.id,
    group: line.group,
    text: line.text,
    file: `${line.id}.mp3`,
    bytes: fs.statSync(file).size,
  });
}

const existing = (previous.lines ?? []).filter(
  (line) => !lines.some((item) => item.id === line.id),
);
const manifest = {
  voice: WEREWOLF_VOICE,
  rate: WEREWOLF_DEFAULT_RATE,
  updatedAt: new Date().toISOString(),
  lines: [...existing, ...lines].sort((a, b) => a.id.localeCompare(b.id)),
};
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

const totalBytes = manifest.lines.reduce((sum, line) => sum + line.bytes, 0);
console.log(
  `\n完成：新生成 ${made} 条，跳过 ${skipped} 条，共 ${manifest.lines.length} 条 / ${(totalBytes / 1024).toFixed(0)} KB`,
);
