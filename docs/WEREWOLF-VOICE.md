# 狼人杀主持语音（预生成方案 A）

系统主持不接运行时 TTS：**台词离线生成成 mp3，游戏里只播文件**。
这样没有宿主 CPU 占用、没有合成延迟、不依赖联网，音色和停顿也稳定。

## 一、台词表

唯一事实源：[`shared/werewolf-lines.ts`](../shared/werewolf-lines.ts)。

- 固定句 39 条，按 `group` 分组：`open / guard / wolf / witch / seer / dawn / speech / vote / end`
- 座位句 12 条：`seat-1` … `seat-12`
- 变量不用昵称，用**座位号**拼句，避免运行时合成任意文本：

| 场景              | 播放序列                                                          |
| ----------------- | ----------------------------------------------------------------- |
| 天亮死讯          | `dawn-dead`（昨晚，）+ `seat-3`（3 号）+ `seat-out`（玩家出局。） |
| 投票放逐          | `seat-3`（3 号）+ `vote-out`（玩家被放逐。）                      |
| 守 / 刀 / 验 / 毒 | 固定句 + 屏幕高亮座位，不念名字                                   |

## 二、音频

- 目录：[`public/voice/werewolf/`](../public/voice/werewolf/)，51 条 mp3，约 770 KB
- 清单：`manifest.json`（id、文本、文件、体积），用于增量更新
- 音色：`zh-CN-YunxiNeural`（男声，偏稳），默认语速 `-8%`，夜间句子 `-14%`
- 服务端已经能正确返回 `audio/mpeg`（`server/index.ts` 的 MIME 表）

## 三、重新生成

生成时需要一个能跑 `edge-tts` 的 Python（只是构建期，运行期不需要）：

```bash
pip install edge-tts

# 全量（文本没变的会跳过）
node --import tsx scripts/tts/build-werewolf-voice.mjs

# 强制全部重生成 / 只生成某一组
node --import tsx scripts/tts/build-werewolf-voice.mjs --force
node --import tsx scripts/tts/build-werewolf-voice.mjs --only dawn
```

如果 Python 不在 PATH 上，用 `PYTHON` 指定：

```powershell
$env:PYTHON='C:\path\to\python.exe'
node --import tsx scripts/tts/build-werewolf-voice.mjs
```

改了台词文本后，脚本会检测到文本变化并只重生成那几条。

## 四、换成完全本地的 TTS

`scripts/tts/build-werewolf-voice.mjs` 里只有一个 `synthesize(text, rate, file)`。
把这一处换成 [Kokoro-82M（Apache-2.0，有中文音色）](https://huggingface.co/WWWekyou/Kokoro-82M-v1.1-zh)、
[CosyVoice（Apache-2.0）](https://localaiaudio.com/blog/best-open-source-tts-models) 或
[Piper（MIT，zh_CN-huayan）](https://huggingface.co/Trelis/piper-zh-cn-huayan-medium)，
输出目录和文件名不变，游戏侧一行代码都不用改。

> `edge-tts` 走的是微软的在线语音接口，属于非官方用法。生成的音频已经入库，运行时不依赖它；
> 如果这个项目要商业分发，建议用上面这些 Apache / MIT 的模型重新生成一遍，避免许可和条款风险。

## 五、播放约定

- **只有大屏播放**，手机不出声，否则一桌 8 台手机会各念一遍。
- 播放入口在 [`src/lib/werewolf-voice.ts`](../src/lib/werewolf-voice.ts)：
  `preloadWerewolfVoice()`、`playWerewolfLine(id)`、`playWerewolfSequence(ids)`、`deathLine(seat)`、`voteOutLine(seat)`。
- 播放失败（文件缺失、浏览器拦截自动播放）不阻塞游戏：调用方忽略 rejected promise，同时大屏显示字幕条。
- 自动播放限制：大屏需要一次用户手势后才能出声，建议在「开局」按钮里调用一次 `playWerewolfLine("open-game")`，之后就能正常播放。
- 建议用音频时长驱动阶段：`max(lineDuration, 配置秒数)`，避免台词没念完就被切走（实现时从 `audio.duration` 读）。

## 七、编号与 TTS

每个玩家开局按座位顺序拿一个 1–N 的编号，整局不变；TTS 只念编号，不念昵称。

- 编号 1–12 已经各有一条音频（`seat-1` … `seat-12`），拼句即可覆盖所有「几号玩家」的说法。
- 编号必须**从 1 开始、连续、整局固定**：中途出局/掉线/重连都不能改号，否则「3 号」的音频会指错人。
- 大屏和手机都要显示编号（例如「3 号 · 阿哲」），发言顺序、投票列表、死讯都按编号排。
- 念法：`3 号` 读「三号」，`10 号` 读「十号」；如果想用无线电腔的「幺号」，把座位台词改成「幺号」重生成即可。
- 超过 12 人时，扩展 `shared/werewolf-lines.ts` 里的座位表并重跑生成脚本，新增的号才会有音频。

## 六、还没做

- 游戏本身（`server/games/werewolf.ts`）还没实现，目前只有台词、音频和播放封装。
- 背景音乐与音效还没接；夜间氛围音可以走现有 `src/lib/sound.ts` 的 WebAudio 通道。
- 台词分组还没和状态机绑定（哪个 phase 播哪条），实现时在引擎里发 `lineId` 即可。
