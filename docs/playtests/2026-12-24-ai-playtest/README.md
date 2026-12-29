# playGo · 3 个 AI 对局测试报告

- 时间：2026-12-24 20:22–21:00（Asia/Shanghai）
- 分支：`feat/skies-m0`，服务端由当前源码 bundle 后以生产模式跑在 `127.0.0.1:8791`
- 测试员：3 个独立 AI 子代理 —— **AI-蓝**（seat blue）、**AI-橙**（orange）、**AI-绿**（green）；模型均为 **`deepseek-account/deepseek-flash`（DeepSeek-V4.1-Flash，reasoningEffort=high）**，继承 DSH 默认模型（已从子代理会话的 `model/selection` 核对）
- 方法：每个 AI 用 `arena.mjs`（自建本地 WS 控制台，仅放在 `.tmp/ai-playtest/`，不改产品代码）拿自己座位的 `room.state`，写自动脚本调用真实的 `game.action` / 聊天，在真房间里玩到 `ended`
- 4/6 人游戏另加 **脚本陪练**：谁是卧底 +陪练1（4 人）；传画接龙 +陪练1（4 人）；经典狼人杀 +陪练1/2/3（6 人）。陪练只凑人数、不是 AI 测试员
- 原始记录：[findings-blue.md](evidence/findings-blue.md)、[findings-orange.md](evidence/findings-orange.md)、[findings-green.md](evidence/findings-green.md)（每局结果/证据）；lead 复验：[lead-evidence.md](evidence/lead-evidence.md)、[repro-reconnect.mjs](evidence/repro-reconnect.mjs)、[repro-reconnect-output.txt](evidence/repro-reconnect-output.txt)。各局自动脚本与完整 state 流水只留在本地 `.tmp/`，未入库。
- **截图**：22:28–22:37 用同一批 AI 自动脚本在真房间复跑第二轮，Chrome 观战大屏实际渲染，逐局抓屏 → [SCREENSHOTS.md](SCREENSHOTS.md)、[screenshots/](screenshots/)（43 张裁剪好的 PNG）、总览 [gallery-heroes.png](gallery-heroes.png)。第二轮随机性与下表第一轮略有差异（以截图为准）。

## 一句话结论

**可以：3 个 AI 已经把 13 个游戏全部实际玩到结算（13/13 ended）。** 发现 1 个会直接破坏计分的严重 bug（两真一假），1 组能复现的断线重连/离开房间状态 bug，拆弹手册与多模块操作问题，以及一批票型/结算展示、答案公开和规则边界问题。整体框架能跑通，问题集中在信息裁剪后的展示字段与个别校验分支。

## 对局结果（都是实际跑完的状态）

| 游戏                 | 实际结果                                                              | 备注                                                                                                                              |
| -------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 谁最可能 most-likely | AI-绿 4 > 蓝 3 > 橙 1，绿胜                                           | 8/8 题，无加赛；逐轮票型/得分核对一致                                                                                             |
| 两真一假 two-truths  | 蓝 2 / 橙 2 / 绿 2，draw                                              | 3 位主角全轮完；**平局是投票 index 被剥导致的假结果**（见 BUG-1）                                                                 |
| 同一秒 sync-tap      | 12/12 关一次过，全队 win，剩 3 条命                                   | 最终关 deltaMs=8、阈值 55ms；实测 ready≈1.5s、window 2–4.5s                                                                       |
| 一起 UNO uno         | AI-橙 胜                                                              | 结束手牌 蓝3 / 橙0 / 绿3；21 次出牌 + 2 次摸牌；数值/功能牌逐次核对                                                               |
| 一愚惊人 yiyu        | 橙队 B 3 : 2 青队 A（蓝+绿），橙队胜                                  | 测试调快规则：目标分 3、20 秒；6 回合，含 2 次 rush；word 隐私正常                                                                |
| 你画我猜 draw        | AI-蓝胜：蓝9 > 橙6 > 绿5                                              | 测试调快规则：每人 1 轮、每轮 30 秒；3 轮画手 蓝→橙→绿；全员猜对与超时两条计分路径都跑到                                          |
| 拍颜色 color         | AI-绿胜：绿274.6 > 橙269.6 > 蓝259.5                                  | 3 轮；ΔE/得分独立复算 9/9 一致；玩家结果无 photo 泄漏                                                                             |
| 协作开锁 lockpick    | 5/5 关全解，全队 win                                                  | 密码 3351 / 7297 / 4845 / 4290 / 8689；3 次错误来自 AI 自己的解析 bug，第 3 关扣了一次 attempt；40s 内通关                        |
| 合作拆弹 defuse      | 4/4 模块拆完，0 失误，全队 win                                        | 持弹者 AI-蓝；模块 wire×2 + sequence + code；约 0.7s（协议直操）                                                                  |
| 键盘天空 skies       | AI-蓝胜：蓝7 > 橙4 > 绿1                                              | 第 1 轮用仓库内置 stage0 fixture（校验通过，7.008s），第 2/3 轮故意提交同一日志 → 正确判 invalid；测试了淘汰/无效轮不淘汰         |
| 谁是卧底 undercover  | 卧底（陪练1，词「小说」）胜，平民词「漫画」                           | 4 人、2 轮；首轮四人各 1 票 → runoff → 淘汰绿；第 2 轮淘汰橙 → 存活 2 人卧底胜                                                    |
| 传画接龙 relay       | 4 步走完、4 条链 reveal、4 人投票后 ended；票数 c0=2,c1=2,c2=0,c3=0   | 按规则应蓝/橙并列 draw；但 `outcome` 没下发（BUG-5）                                                                              |
| 经典狼人杀 werewolf  | 狼队胜（蓝=狼、陪练2=狼；橙=女巫、绿=村民、陪练1=村民、陪练3=预言家） | 3 天；首夜女巫自救平安夜 → 第 1 天投票/runoff 三次平票 → 第 2 天淘汰女巫、夜里村民绿被杀 → 第 3 天夜里村民陪练1 被杀，屠民 → 狼胜 |
| 拍颜色 / 等其余      | 同上                                                                  | 13 个游戏全部到 `ended`                                                                                                           |

## 已实测复现的问题（按严重度）

### BUG-1 【严重】两真一假：`vote.index` 被服务端 zod 剥掉，猜对永远不得分

- 证据：3 名 AI 都实际复现。第 1 轮主角 AI-蓝，`lieIndex=2`；橙/绿投了 `{type:"vote", index:...}`（其中橙投 index=2，正好命中），`votedIds` 有两人；但 reveal 为 `{"lieIndex":2,"votes":[0,0,0],"subjectPoints":2,"correctIds":[]}`，主角白 +2，橙 0 分。三轮全部 `votes:[0,0,0]`、`correctIds:[]`、`subjectPoints:2`，最终 2/2/2 平局。`errors` 全程为空（静默）。
- 根因：`server/hub.ts` 的 `gameActionSchema` 的 `vote` 变体只有 `targetId`/`chainId`，**没有 `index`**（zod 默认 strip 未知键）；`shared/protocol.ts` 的 `TwoTruthsAction` 与 `specs/017-two-truths.md:68` 写的都是 `{type:"vote"; index:number|null}`。引擎 `server/games/two-truths.ts:97-99` 拿到 `undefined`，`undefined !== null && (undefined <0 || undefined>2)` 为 false → 放行；`votes.set(playerId, undefined)`；`revealNow` 里 `counts[undefined] += 1` 变成 NaN，`undefined === lieIndex` 恒 false → 所有票都算猜错、主角每个非弃权投票 +1。
- 修复方向：`vote` 的 zod 分支补 `index: z.number().int().min(0).max(2).nullable().optional()`（或按游戏分开校验）；引擎对 `undefined` 显式拒绝/忽略；再补一条协议测试。
- 证据文件：[findings-blue.md](evidence/findings-blue.md) / [findings-orange.md](evidence/findings-orange.md) / [findings-green.md](evidence/findings-green.md) 的两真一假节；[lead-evidence.md](evidence/lead-evidence.md)。

### BUG-2 【高】party 游戏断线重连后 `connected` 不恢复；`room.leave` 后 party 名单残留

- lead 用独立房间（JXPW）跑 [repro-reconnect.mjs](evidence/repro-reconnect.mjs) 复现（[repro-reconnect-output.txt](evidence/repro-reconnect-output.txt)）：
  - most-likely 3 人，丙断线 → 带 token 重连成功。`room.players[丙].connected=true` 但 `party.players[丙].connected=false`（host 视角同样矛盾）。
  - 随后甲乙各投一票、丙没投，state 直接 `phase=reveal`（`votedIds` 只有甲乙，`carolHadVoted:false`）—— 本应等丙或 20s deadline，重连玩家被提前结束投票、误弃权。
  - 下一轮 vote 时甲 `room.leave`：`room.players` 已无甲，但 `party.players` 仍有甲且 `connected:true`；`connectedCount()` 仍算 3 而只有 2 人能投，永远凑不齐，只能等超时。
- 根因：`server/hub.ts` reconnect 分支只对 `game/uno/color/draw` 调 `setConnected(true)`，**漏了 `record.party?.setConnected(playerId,true)`**；`leaveRoom` 也漏了 `record.party?.setConnected(playerId,false)`（`onClose` 有）。影响全部 9 个 party 游戏，凡按 `connectedCount()` 提前推进的投票轮都会提前揭晓。
- 修复方向：重连补 `party.setConnected(true)`；leaveRoom 补 `party.setConnected(false)`；用 smoke 覆盖。

### BUG-3 【高，UI/规则可读性】合作拆弹：大屏手册缺 4 条剪线规则

- `src/views/party/DefuseView.tsx:222-291` 内联的 `Manual()` 剪线表相对 `server/games/defuse.ts:44-61` 的 `correctWireIndex` 缺 4 个分支：
  - 4 根 无红线 → 第 2 根
  - 5 根 「否则」（最右不是黑且不是恰 1 红）→ 第 2 根
  - 6 根 恰 1 根黄线 → 第 4 根
  - 6 根 ≥2 根黄线 → 第 6 根
- 本局 m4 恰好是「4 根无红」，需要缺失的规则；AI 持弹者是读代码/规格后才解出的，只看大屏手册的玩家会解不出。表头还写着「规则从下往左数 1 2 3…」疑似方向笔误。
- 同一区域：`specs/019-defuse.md:6` 引用的 `src/components/DefuseManual.tsx` 不存在，手册内联在 views 里。

### BUG-4 【高，多模块时】合作拆弹：同类型多个模块操作串台

- `cut/press/dial` 动作都没有 `moduleId`，服务端 `defuse.ts:128-174` 永远找「该类型第一个未解模块」；但 `HolderBoard`(`DefuseView.tsx:112-136`) 对每个未解模块都渲染可操作控件。
- 本局有 m1 wire 和 m4 wire：点 m4 卡片的剪线按钮，实际会作用到 m1 的 wires，可能误剪扣 strike。sequence/code 重复时同理。建议动作带 moduleId，或 UI 只渲染服务端当前目标模块，或服务端按模块顺序显式约束并提示 UI。

### BUG-5 【中】谁是卧底：`tally` 永远为空，票型从不公开

- 14 个状态快照（vote/runoff/tally）里 `tally` 一直 `[]`，`votedIds` 也在 tally 阶段被清空；但能观察到 `runoffIds` 为全员 4 人（首轮四人各 1 票平局），随后 `eliminated` 绿、再下一轮橙。票型数据实际算过，只是从没广播出来。
- 根因：`server/games/undercover.ts` 的 `resolve()`（~195-247 行）算完 `this.tally` 后在所有分支（runoff / 淘汰→tally / 无出局→tally）都立刻 `this.tally=[]`（`endRoundWithoutElimination` 同样清空）再切 phase；`viewFor` 给不出。UI 的 TallyList 永远空白。

### BUG-6 【中】传画接龙：`RelayView.outcome` 永远不下发

- `finishVote()`（`server/games/relay.ts:320-335`）已正确算出 `this.outcome`；但 `viewFor()`（60-119 行）所有分支的返回都没带 `outcome`，ended state 的 keys 里也没有 `outcome`。
- 实测票数 `voteTally`: c0=2(蓝)、c1=2(橙)、c2=0、c3=0 → 应为 `{result:"draw",winnerIds:[蓝,橙]}`；客户端只能从 voteTally 自己反推，`PartyEnded outcome={view.outcome}` 拿到 undefined。

### BUG-7 【中】传画接龙：纯标点猜词被接受（spec 明确无效）

- `specs/014-relay.md:37` 写「纯标点视为无效」；`relay.ts:152-161` 只检查 trim 后长度 1–20。
- 实测 AI-绿在 step3 提交 `{type:"guess",text:"。。。"}` 被接受并写入链 c3 末节点（`text:"。。。", timeout:false`），不是超时占位。

### BUG-8 【中】协作开锁：每关结束不公开答案（spec 要求成功/失败都公开）

- `specs/022-lockpick.md:48,63,93` 明确要求每关结束公开该关答案；但 `LockpickView` 没有 answer/code 字段，`server/games/lockpick.ts:138-153` 的 `viewFor` 不返回答案。
- 猜对后 `action()` 在同一个调用里 `startStage()` 立即重置 `lastGuess/lastGuessOk/clues`，所以过关后拿不到刚才答案（只有最后 S5 因为 ended 没有再重置，才留下 lastGuessOk=true）。失败满 3 次后的答案同样看不到。

### BUG-9 【中】同一秒：把「随机等待」放到 window 之后，防数拍子的随机等待失效

- 实测 12/12 关：ready 恒约 1.50s（1492–1563ms，spec 写随机 1.5–4s）；window 首见 `deadline-now` 2.1–4.4s（spec 写固定 2s）。即：`server/games/sync-tap.ts:96-101` 在 ready 到点时抽 random extra 并直接进入 `phase="window"` 且 `deadline=now+extra+2000`；`action()` 的 window 分支不区分真正的开窗时刻，**刚进入 window（真正窗口还没开）时的 tap 会被接受、不算 early**。
- 影响：理论上被抢跑的随机等待可以被数拍子；本局 AI 故意按 `deadline-700` 对齐，所以 12 关全过、deltaMs 2–9ms，没有触发失败。若修：把随机量放到 ready deadline，window 固定 2s（或 action 内比较开窗时刻）。

### BUG-10 【低】一起 UNO：`lastEvent` 的「打出/摸牌过/选择不出」被「轮到 X」覆盖

- `uno.ts` 先 `emit("X 打出 …")`，随即 `applyEffect → emitNextTurn` 再 `emit("轮到 Y")`，`lastEvent` 只剩最后一句。实测 50 个 state 中 `lastEvent.text` 只有「开局…」「轮到 X」「X 摸了一张，可以出」「X 打完手牌，获胜！」；UI 只显示 `lastEvent.text`，所以玩家看不到谁打了什么牌，也看不到「摸了一张，过 / 选择不出」。
- 建议把动作事件与「轮到谁」分开，或保留动作事件。

### BUG-11 【中，静态】键盘天空：最高分并列比的是「最后一轮用时」不是总用时

- `specs/026-keyboard-skies.md:54` 写「并列则比较总用时」；`skies.ts` 的 `finish()` 用 `entry.time`，而 `nextRound()` 对 active 把 `entry.time=null`，没有累计总用时字段。本局 7 vs 4 没并列未触发；同分时会拿最后一轮（可能 null→Infinity）比较。
- 另：`rankOrder` 把 invalid 完赛者排在「尚未完赛者」之前；spec 原文可理解为 invalid 排最后（`specs/026-keyboard-skies.md:50`）。本局第 2 轮 invalid 已完赛、没有未完成者，所以未暴露。

### BUG-12 【低，静态】拍颜色：deadline 之后、下一次 tick 之前仍可能接受 shoot

- `server/games/color.ts:136-158` 的 `action()` 不检查 `now < deadline`（draw 的 `guess` 有检查），只靠 tick 在 deadline 后 resolve。500ms tick 下有最多约 0.5s 的迟到提交可能被接受并计分。未实际抢发复现。

### BUG-13 【中】经典狼人杀：平票进 runoff 时把初始票型清空

- `werewolf.ts:573-584` 的 `resolveVote()` 算完 tally 后，平票分支马上 `this.tally=[]; this.votes.clear(); phase="runoff"`。实测 D1 vote 后直接 runoff、`tally=[]`、`votedIds=[]`，只能从 `runoffIds=[3,5,6]` 猜平票者，原始票数分布看不到；只有 D2 唯一放逐后（lastWords 阶段）tally 才有值。spec/接口希望大屏能看票型。

### 其他较小/文档观察（不作为主要 bug）

- **两真一假**：zod 的 write 分支允许 1–40 字，引擎要求 trim 后 5–40 字；`specs/017` 的 `votedCount` 实际是 `votedIds: string[]`。
- **一起 UNO**：`lastEvent` 的实时性属于 UI 体验；无规则错误。
- **拍颜色**：最终同分没有 tie-break 规则（spec 未定义），本局未同分。
- **合作拆弹**：`DefuseView` 没有 spec 写的 `activeModuleId`；sequence 模块没有 progress 字段，正确按到第几步在视图里看不出来（只能看服务端内部）；`submit` 分支基本不可达（第 4 位 dial 自动提交）；手册文件名是 spec 里不存在的 `src/components/DefuseManual.tsx`。
- **协作开锁**：`LockpickView` 没有 spec 的每关答案；另有未复现竞态：correct 后同一 action 里 `startStage()`，无 stage token，后到的同一正确答案会被拿去比较新关、可能误扣新关 attempts（spec 47「后到判已结算」）。本局大家按约定等 1.1–1.6s 再提交，没有触发。
- **传画接龙**：spec 允许投票弃权，但 `RelayAction.vote` 的 `chainId` 必填、无 null 路径，无法弃权；step 阶段 `revealIndex` 阶段的 view 会带全部 chains（是否算提前泄漏可讨论，vote 展示需要）。
- **一愚惊人**：rush 回合的描述者仍可 `correct` 给自己队 +1（实现允许 describer correct，spec 只写「猜对的人」？需裁定）；`guesses` 最多保留最近 8 条。
- **同一秒**：非参赛者（如大屏裁判席）在 countdown/ready 发 tap 会走到 `fail(now,"early")` 分支——`sync-tap.ts:73-81` 先判 phase 再判是否参赛者，可能扣全队命（未实测）；spec 说在线不足 2 人本局结束，但实现没有该逻辑。
- **经典狼人杀**：spec 写「狼人能看到队友当前选择」，`WerewolfView.teammates` 只有名单，没有队友刀票选择字段（未实现）；快速切阶段时聊天可能被限流 `RATE_LIMITED`（AI-橙 实测遗言聊天被丢 1 条，动作不受影响）。
- **谁最可能**：8 题全 0 分时 `leaders()` 把所有人当作并列第一触发加赛（本局未触发；`buildOutcome` 对 0 分 winnerIds 为空，口径不一致）；spec 写「全员弃权直接下一题」但实现仍走 reveal 7s。
- **文档**：`specs/015-most-likely.md:6` 的 `src/views/MostLikelyView.tsx` 路径不存在（实际 `src/views/party/MostLikelyView.tsx`）；`docs/PROTOCOL.md` / spec 若干字段漂移（draw 无 winnerId 字段，UI 自算；`RelayView` 实际字段与 spec 列表也不同）。
- **你画我猜**：ended 的 `state.draw` 没有 `winnerId`（类里有，`viewFor`/协议类型都没有；UI 自己按 scores+timeMs 排序）；这不是规则 bug，只是 lead 提示里的字段与实现不一致。`draw.ts` 的计分/时间公式逐项核对通过。

## 方法边界（哪些没有覆盖）

- 全程是 **WebSocket 协议层** 的自动化对局（3 个 AI 子代理真的发动作/看自己裁剪后的 state），**不是浏览器 UI 点击**；涉及 UI 的结论（拆弹手册、UI 显示 lastEvent、胜者展示等）来自读源码。
- 为压缩时间改了两处房间规则：一愚惊人 `targetScore=3, roundSeconds=20`（默认 8/60）；你画我猜 `roundsPerPlayer=1, roundSeconds=30`（默认 1/80），并加了 3 个 customWords。其余按默认规则。
- 键盘天空只对第 1 轮用真实有效的 stage0 输入日志；第 2/3 轮（stage1/2）用同一日志故意测 invalid → 有效通关 stage1/2 的物理重放没有覆盖；也没有做 10Hz `skies.progress/frame` 的真实前端渲染。
- 没有系统覆盖所有边界：各游戏掉线/超时/非法动作只做了部分；狼人杀 6 人局没有守卫/猎人，所以没测 guardian/hunter/毒药；多人局只用了脚本陪练；游戏默认的完整时长未跑。
- AI 测试脚本本身出现过 2 次自写解析错（锁开错一次 4045 → 第 3 关扣 1 次 attempt；画猜若干误报），已和产品 bug 区分，不计入缺陷。

## 复现资产

- [SCREENSHOTS.md](SCREENSHOTS.md)：13 局截图索引（43 张 `screenshots/*.png`；总览 [gallery-heroes.png](gallery-heroes.png)、[contact-sheet.png](contact-sheet.png)）
- [evidence/lead-evidence.md](evidence/lead-evidence.md)：lead 逐条复核的关键证据摘录
- [evidence/repro-reconnect.mjs](evidence/repro-reconnect.mjs)、[evidence/repro-reconnect-output.txt](evidence/repro-reconnect-output.txt)：BUG-2 最小复现（独立房间）
- [evidence/findings-blue.md](evidence/findings-blue.md)、[evidence/findings-orange.md](evidence/findings-orange.md)、[evidence/findings-green.md](evidence/findings-green.md)：3 位 AI 的逐局发现与证据
- 未入库的本地临时资产（仍在工作区 `.tmp/ai-playtest/`）：`arena.mjs` / `client.mjs` / `player.mjs` / `fillers.mjs`（对局控制台）；`agents/<seat>-<game>.mjs` 自动脚本与 `.json/.jsonl/.log` 流水；`run2-agents/` 第二轮脚本与日志；`logs/` 服务与对局日志
