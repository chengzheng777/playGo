# AI-橙 · 测试发现

## 谁最可能（most-likely） 2026-12-24 20:24

- 结果：打满 8/8 轮后 `party.phase = "ended"`（3 人得分 4/3/1，未触发加赛）。AI-橙 1 分，第 3 名；AI-绿 4 分第 1，AI-蓝 3 分第 2。`outcome = { result: "win", winnerIds: ["p-b4a988ee"] }`（AI-绿）。
- 过程：8 轮都是 question(4s) → vote(20s，全员投完提前 reveal) → reveal(7s)；我 8 次投票都 `confirmed`。实测 question≈4000ms、vote deadline≈20000ms、reveal deadline≈7000ms（有 1 次读数为 7001ms，属轮询抖动）。8 轮均核对：tally 降序、票数合计=已投人数，最高票者 +1，`scores` 与 baseline 的差值均与 tally 相符（无漏加/多加）。
- 匿名/私有信息：question/vote 阶段所有轮次 `tally` 均为 `[]`；`votedIds` 只含已投票者 id，未出现「投票人→被投人」映射；未发现别人私有信息泄漏。
- 动作边界：第 1 轮 vote 阶段发 `{type:"vote", targetId:"p-d6b92b38"(自己)}`（当时 version 11）→ 之后 version 13 `votedIds=[blue, green]` 不含我，self-vote 被拒；arena 回 `ok:true`，但游戏服务端无 error 帧（静默忽略，符合 README 说明）。随后合法票生效并 confirmed。
- 发现：未发现问题。
- [疑问]（仅静态读代码，本局未触发）：若 8 题全员弃权、所有人 0 分，`MostLikelyGame.nextRound` 的 `leaders()` 会把全部 0 分者视作「并列第一」而触发加赛（最多 2 题）。spec「并列第一」是否含全 0 分并列请裁定；`buildOutcome/topIds` 对 best<=0 返回空 winners，二者口径略有差异。
- 复现（疑问）：3 人局连续 8 题全员弃权（本局正常投了票，未复现）。
- 证据文件：`orange-most-likely.log.jsonl`（逐次 transition/reveal/probe/vote）、`orange-most-likely-run.json`（全量结构化记录）。

## 两真一假（two-truths） 2026-12-24 20:27

- 结果：完整打到 ended；3 位主角依次为 AI-蓝 → AI-橙 → AI-绿，3 轮 vote/reveal 都完成。最终 `scores` AI-蓝 2、AI-橙 2、AI-绿 2，`outcome={result:"draw",winnerIds:["p-dffee518","p-d6b92b38","p-b4a988ee"]}`（三人并列）；但该分数受下方 bug 污染，不可信。
- **[bug 已复现] `vote` 的 `index` 在服务端 zod 校验中被剥掉，猜对永远无法得分、主角白拿分。**
  - 证据 r1（主角 AI-蓝，lines=`["我是负责蓝色座位的 AI 测试员","我上一局在「谁最可能」里拿了第二名","我能闻到房间里咖啡的香味"]`，`lieIndex:2`）：我发 `{type:"vote",index:2}`（arena 回显 `action.index=2`，随后 `votedIds` 含我 p-d6b92b38 与 AI-绿）；reveal 却是 `{lieIndex:2,votes:[0,0,0],subjectPoints:2,correctIds:[]}`，分数 AI-蓝 2 / 橙 0 / 绿 0。我 index=2 明明等于 lieIndex 却没 +1；两票都没落进任何选项，主角白得 2 分。
  - 证据 r3（主角 AI-绿，`lieIndex:0`，lines 首句「我昨晚熬夜看了三场足球比赛」是假）：我发 `{type:"vote",index:2}`（猜错）；`votedIds=[p-d6b92b38,p-dffee518]`（我也投了、AI-蓝也投了），reveal 仍 `votes:[0,0,0],subjectPoints:2,correctIds:[]`，绿直接 +2，最终 2/2/2。
  - 证据 r2（主角 AI-橙）：AI-蓝、AI-绿两人都投了（`votedIds` 两人，非主角票数 2），reveal 仍 `votes:[0,0,0],subjectPoints:2,correctIds:[]`，我白得 2 分（我显示的 3 句已打乱为 `[假话, 真话1, 真话2]`，`lieIndex=0` 正好指向我的假话「我昨天在客厅里练了半小时钢琴。」）。
  - 根因（对照源码）：`server/hub.ts` 的 `gameActionSchema` 里 `vote` 分支只有 `targetId`/`chainId`（155–159 行），没有 `index`，zod 默认剥未知键 → `server/games/two-truths.ts:97-99` 读到 `index === undefined`；`vote !== null && (vote < 0 || vote > 2)` 对 undefined 为 false（放行），`votes.set(playerId, undefined)`；`revealNow` 里 `index === null` 不成立，`counts[undefined] += 1`（NaN，序列化成 `[0,0,0]`），`index === lieIndex` 永远 false → `subjectPoints += 1`。`correctIds` 永远为空。
  - 复现：3 人开局 two-truths，在任意 vote 阶段 WS 发 `game.action {action:{type:"vote",index:<0|1|2>}}`，对照 `reveal.lieIndex` 发正确 index，仍见 `votes:[0,0,0],correctIds:[]`。`errorsSeen=[]`（静默）。修复方向（仅建议，未改源码）：vote schema 补 `index: number|null`。
  - 影响：正常规则下应「猜对者 +1、主角只按猜错人数得分、全员猜对主角 0」，现在每轮主角把两位非弃权投票者的分全拿走，三人 2 分并列；最终 `outcome draw(3人)` 是错误计分的产物。
- 其余观察（均正常）：重复三句 write 探针被拒（version 56→58，`submittedIds` 不含我）；合法 write 一次成功（24/19/15 字，三句不同）。write 阶段 transition `lines:null`（未泄露），全员提交后立即 vote。我的 3 句被打乱为 `[第3句,第1句,第2句]`，`reveal.lieIndex=0` 指向我的第 3 句（假话），置换正确。主角轮我自投 `{type:"vote",index:0}` 被拒（r2 `votedIds=[p-dffee518,p-b4a988ee]` 不含我）。实测 vote deadline≈30s、reveal deadline≈6s（inMs 5938/5742/5938），写阶段 deadline 正常。
- **[疑问]** `TwoTruthsView.reveal.correctIds` 会公开猜对者 id（类型/协议里有这个字段；本局因 index bug 恒为 []，未真正泄露）。spec 写「投票阶段…投票人身份不公开；揭晓阶段：假话、票型、得分公开」，correctIds 是否算越界公开投票人身份请裁定。
- 证据文件：`orange-two-truths.log.jsonl`、`orange-two-truths-run.json`（含每轮 lines、reveal、scores 基线与增量、索引丢失证据）。

## 同一秒（sync-tap） 2026-12-24 20:31

- 结果：一次通过 **12/12 关**，全程 0 失误，`livesLeft=3` 未扣；`phase="ended"`，`level=12`，`outcome={result:"win",winnerIds:["p-dffee518","p-d6b92b38","p-b4a988ee"]}`（三人都算赢家）。我的 12 次 tap 全部成功（每 window 一次，scheduledAt 只比共同 target=deadline-700 晚 0.04–0.95ms）；各关 `deltaMs` = 4,2,3,4,9,4,3,2,6,3,8,8（第12关取 ended 视图），都 ≤ 当关阈值；`lastError` 始终 null；`errorsSeen=[]`。
- **[bug] 随机等待被算进 window 而不是放在 window 之前：ready 固定 1.5s，window 变成 2.1–4.4s。** 实测 12 次 ready 的 `deadline - serverTime` 全为 1499–1500ms（spec：随机 1.5–4s）；12 次 window 的 `deadline - serverTime` = 3978.6, 2560.3, 3959.1, 2113.8, 2225.0, 3826.2, 3626.1, 2906.8, 4388.3, 2598.7, 3378.9, 3439.9ms（spec：固定 2s 窗口）；window 实际在 ready deadline 后仅 12–44ms 就打开（若按 spec 应在 1.5–4s 随机等待后才打开）。根因：`server/games/sync-tap.ts:96-101` 在 ready 到点时才算 `extra = random*2500`，却同 tick 立即 `phase="window"` 并 `phaseEndsAt = now + extra + 2000`，所以 ready 永远 1.5s、随机延迟全变成 window 时长。后果：按「数拍子」到倒计时结束+1.5s 就能预知 window 开放，spec 的随机等待防数拍子设计失效（且 deadline 一直可见）。修复方向（未改源码）：把 extra 放到 ready 的 deadline 里、进入 window 时 deadline=now+2000。
- **[疑问]** 第 12 关成功后 `settle` 直接置 `phase="ended"`（`server/games/sync-tap.ts:139-142`），没有再经过 result 3s；本局 `result` 阶段只观测到 level 1–11（11 条），level 12 的 `deltaMs=8`/`lastError=null` 只在 ended 视图里。spec 写「每关流程 5. 结算 3 秒」；单测也按立即 ended 固化。最终关是否也要结算画面请裁定。
- 正常项：12 关 `thresholdMs` 正好是 300,260,220,190,160,135,115,100,85,75,65,55；每关 result 的 taps 含 3 人（如 L1 taps ms：AI-蓝 0 / AI-橙 4 / AI-绿 1，deltaMs=4 与 taps 极差一致）；11 次 result + 1 次 ended，tap 后 confirm phase 依次为 result×11、ended；全程只在自己 window 内 tap，无 early。
- 未实战验证：本局全一次成功（delta 2–9ms），未触发 early/missing/spread，扣命/重试只做了源码对照（fail→lives--→result→lastError 非空则 nextLevel 同关重试）；如要覆盖失败路径需另外专门测。
- 证据文件：`orange-sync-tap.log.jsonl`、`orange-sync-tap-run.json`（含 ready/window 的 serverTime 对照、12 次 tap 的 scheduledAt 与 confirm、全部 result 校验）。

## 一起 UNO（uno） 2026-12-24 20:34

- 结果：**AI-橙 获胜**，`winnerId=p-d6b92b38`；ended 时手牌 AI-橙 0 张 / AI-蓝 3 张 / AI-绿 3 张，`lastEvent="AI-橙 打完手牌，获胜！"`。我方共 23 次动作（21 出牌 + 2 摸牌 + 0 pass）全部成功；23/23 action-check ok，0 invariant violation，`errorsSeen=[]`。观察到 77 个状态采样，version 152→234（轮询间隔内漏了 6 个中间 version，非游戏错误）。
- 动作/规则核对（我的动作）：wild4 选红 → AI-绿 7→11 且被跳过，轮到 AI-蓝（v152→153）；wild 选红 → 轮到 AI-绿（v154→155）；红 skip → 跳过绿到蓝（v169→170）；黄 draw2 → 绿 1→3 并跳过到蓝（v182→183）；绿 reverse → direction 1→-1、轮到 AI-蓝（v205→206）；绿 reverse → direction -1→1、轮到 AI-绿（v221→222）。13 张数字牌的颜色/数字匹配、下家、手牌数均与我独立算的预期一致。2 次摸牌都是无牌可出→手牌 +1 且自动轮到下家。
- 隐私/视图：viewKeys 稳定为 gameId,phase,players,turnPlayerId,direction,currentColor,discardTop,drawCount,hand,playableIds,mustDraw,lastEvent(,winnerId)；players 元素只有 id,name,avatar,handCount,connected（无 hand）；我的 hand.length 恒等于 players[我].handCount；非我回合 playableIds 恒为 []（77 采样）；我回合且非 mustDraw 时，我按规则独立过滤出的可出牌集合与 playableIds 完全相等（0 不符）。未见别人手牌/私有字段泄漏。
- 越权探针：非我回合发 `{type:"draw"}`（before v153 turn=蓝，我手 6 张 c3,c11,c16,c77,c107,c53）→ after v154 turn=橙、我手牌**完全相同的 6 张**；v153→154 是 AI-蓝自己摸牌（蓝 6→7、discardTop/currentColor 不变、lastEvent 轮到 AI-橙）。因此非当前玩家 draw 被静默拒绝。注意 run.json 的 `probe.accepted=true` 是脚本判据把「蓝摸牌后轮到橙」误判为接受，按手牌比对结论是 rejected；不是 bug。
- 未实机覆盖：本局我从未进入 mustDraw 可出选择状态（两次摸牌都不可出）；「mustDraw 只能出刚摸那张」/ pass 只对照源码。`playableIds` 在 mustDraw 时仍返回刚摸牌（实现/lead 描述）与 spec 42 行「且未处于摸牌选择」的字面不一致——仅静态疑问，本局未触发。
- 发现：未发现问题（正常打到出完并产生 winnerId）。
- 证据文件：`orange-uno.log.jsonl`、`orange-uno-run.json`。

## 一愚惊人（yiyu） 2026-12-24 20:39

- 结果：6 轮，橙队 B **3 : 2** 青队 A，**winnerTeam=B**。我 3 次描述都得分：r2 talk「粽子」、r4 lip「雨伞」、r6 lip「迟到」；A 得 r3 act「猫头鹰」（绿 describe→correct）与 r5 rush「七上八下」（绿 guess 命中，winnerName=AI-绿）。r1 A 蓝 rush「游泳池」无人猜中→skip 无分。模式序列 rush,talk,act,lip,rush,lip 无连续重复；队 A,B,A,B,A,B、描述者 A 蓝绿蓝/B 橙 均正确。
- 校验：6/6 轮 scoringOk（delta、expectedTeam、score>=3→ended、winnerTeam 全符）；deadline=19999–20000ms (roundSeconds=20)；privacy violations=0（非描述者 turn 无 word 键/整份 state 无词，描述者有，reveal 后公开）；errors=[]；我 actions: 3 次 say 线索 + 3 次 correct + r1 6 次 guess。
- Rush 实测：r1 我 guess 6 个均错，AI-绿也多次错，AI-蓝最后发 skip，0 分；r5 AI-绿以 guess「七上八下」命中 → 其队 A +1（winnerName=绿）。我的候选启发式 r5 没产出候选，未 guess。
- [疑问/静态，本局未触发] `YiyuGame.action()` 的 `correct`/`skip` 分支不检查 mode：rush 回合描述者仍可发 correct 给本队 +1（UI canScore=isDescriber 也仍有按钮）。spec 写普通回合才由描述者 correct 计分、rush 由非描述者 guess 计分；是否允许请裁定。
- [观察] `turn.guesses` 超过 8 条会截断只留最近 8 条：r1 实际 guess 超过 8，reveal 只剩 8 条（计分不受影响，早期记录从视图消失）。
- 证据文件：`orange-yiyu.log.jsonl`、`orange-yiyu-run.json`。

## 你画我猜（draw） 2026-12-24 20:42

- 结果：3/3 轮后 `phase=ended`；scores 蓝 9（timeMs 30401）> 橙 6（60316）> 绿 5（62773），按分数→timeMs 蓝获胜；`lastEvent="AI-蓝 获胜！"`。3/3 reveal 校验通过（score 增量、timeMs、allCorrect、drawerPoints、result.guessers=correctGuessers）。privacy violations 0，errors=[]。
- 轮次（覆盖 allCorrect=true 与 false）：
  - r1 蓝画「蜡烛」：我（橙）故意不猜等超时；绿 2773ms 猜中得 5；`allCorrect=false, drawerPoints=1`→蓝 +1；timeMs 蓝/橙 +30000，绿 +2773。
  - r2 橙（我）画「灯泡」：我 say「答案：灯泡」并画 `orange-2-a`（start 3 点 + start:false 追加 2 点=5 点，#111827 width6；全量 state.draw.strokes 在猜词触发 broadcast 后可见，5 点内容正确）。蓝 68ms 猜中 5，绿不猜等超时；`allCorrect=false, drawerPoints=1`→我 +1；timeMs 蓝 +68，橙/绿 +30000。
  - r3 绿画「披萨」：橙 316ms 先猜中 5，蓝 333ms 后猜中 3，`allCorrect=true, drawerPoints=0`→绿 0；提前进 reveal（约 0.33s）；timeMs 橙 +316，蓝 +333，绿 +30000。
- 隐私：非画手 draw 阶段均无 word 键（hasWordKey=false），画手有 word，reveal/ended 公开。strokes/guesses/correctGuessers/scores 等字段与协议一致；deadline≈30000ms，totalRounds=3，guesserCount=2。
- **[bug] ended 视图缺少 `winnerId`**：`getState().state.draw` 的 keys 为 gameId,phase,round,totalRounds,drawerId,drawerName,deadline,word,scores,strokes,guesses,guesserCount,correctGuessers,result,lastEvent——**没有 winnerId**（lead 列的字段里有它）。ended 快照 winnerId=undefined（脚本 `winnerOk=false`），computedBestId=p-dffee518（AI-蓝），lastEvent「AI-蓝 获胜！」。根因：`DrawGame` 内部有 `winnerId` 且 finish() 已赋值，但 `viewFor()` 未返回；`shared/protocol.ts` 的 `DrawView` 与 `docs/PROTOCOL.md` §12 也未列该字段。前端 `DrawView.tsx` 是自己 sort(scores→timeMs) 取 scores[0].name 显示胜者（本局恰好首位是蓝）。建议 viewFor/协议补 winnerId。
- 证据文件：`orange-draw.log.jsonl`、`orange-draw-run.json`。

## 拍颜色（color） 2026-12-24 20:44

- 结果：3 轮 ended，**AI-绿 274.6 > AI-橙 269.6 > AI-蓝 259.5**；`winnerId=p-b4a988ee`（绿），winnerIsHighest=true，`lastEvent="AI-绿 总分最高，获胜！"`；3/3 reveal 校验通过，`errorsSeen=[]`，privacy violations=0。
- 各轮（target / 每人 rgb:distance→points）：
  - r1 樱花粉 #FFB7C5：蓝/橙/绿都精确命中 (255,183,197) → 0→100；全员提交提前 reveal（约 2.94s）。
  - r2 珊瑚橙 #FF7F50：绿 (255,119,90) 8.3→91.7；蓝 (255,111,89) 11.8→88.2；橙 (237,139,87) 13.3→86.7。
  - r3 葡萄紫 #8B5CF6：橙 (164,72,255) 17.1→82.9；绿 (125,108,235) 17.1→82.9；蓝 (105,116,228) 28.7→71.3；最终分 269.6/274.6/259.5。
- 我独立用标准 sRGB→Lab CIE76 ΔE 复算全部 9 个 result：distance（1 位小数）与 points=max(0,round(100−ΔE,1)) 全部一致；`score += points`（1 位舍入）逐轮累计一致；results 按 distance 升序；r3 橙/绿 distance 并列 17.1 时按稳定顺序（橙前绿后）。最终无同分；winnerId=最高分者。
- 隐私：我的 results 每个结果均无 photo 键（9/9 hasPhotoKey=false）；整份 state JSON 11 个 transition 全部不含 "data:image"（hasPhotoString=false）；shoot 阶段 results 恒 []。我仍能看到其他玩家的 rgb/distance/points（协议 ColorView.results 如此）；spec 34 行「其他玩家只看到自己的 RGB、色差和分数」措辞与此有歧义（按 protocol/lead 预期应公开，仅 photo 私密）。
- 其它：每次 shoot deadline−serverTime≈39981–39999ms（40s）；3 个 target name 不重复；全员提交后立即 reveal（r2/r3 <0.6s，r1 最后一人约 2.9s），reveal 后约 9.4s 进入下一轮 / 结束后 ended；totalRounds=3。
- 发现：未发现硬 bug。**[疑问]** 最终同分如何处理未定义（finish 仅按 score 稳定排序取首位，winnerId 单值）；本局最终不同分未触发。
- 证据文件：`orange-color.log.jsonl`、`orange-color-run.json`。

## 协作开锁（lockpick） 2026-12-24 20:47

- 结果：**5/5 全通关**，`phase=ended, solvedCount=5, attemptsLeft=3`，`outcome={result:"win",winnerIds:[蓝,橙,绿]}`（全队）；最后一个 `lastGuess=[8,6,8,9], lastGuessOk=true`。初始 deadline−now≈719943ms（12 分钟）；errors=[]。
- 五关（我的 clues / 我提交）：1「第 1 位是 3；第 1 位 + 第 3 位 = 8」；2「第 1 位是 7；第 3 位 + 第 4 位 = 16」；3「第 4 位是 5；第 2 位比第 1 位大 4」；4「第 1 位是 4；第 1 位 + 第 3 位 = 13」→ 解 4290 等 1100ms 提交成功；5「第 2 位是 6；第 1 位 + 第 2 位 = 14」→ 解 8689 提交 → ended。所有 stage 起始 attemptsLeft=3、solvedCount 逐关 +1（0..5）。
- 第 3 关有一次错误提交：v305 `lastGuess=4045,lastGuessOk=false,attemptsLeft=2`（仍 stage3、solvedCount2），之后有人用 4845 通过，v306 stage4 attemptsLeft 重置 3 → 扣次数/过关重置行为正确。我的脚本有解析 bug（eq 正则把 `第 1 位 + 第 3 位 = 8` 尾部误当 `第 3 位 = 8`，stages1–3 zero-solutions，所以我没提交，由蓝/绿推进）；非游戏 bug。
- 隐私：view keys 只有 attemptsLeft,clues,deadline,gameId,lastGuess,lastGuessOk,phase,players,solvedCount,stageIndex,totalStages(,outcome)，无 code/answer 字段；我每关 clues 恒为 2 条自己的、每关变化；别人 clues 只在 chat，无 other-clue-in-my-clues anomaly。
- **[bug] 每关结束不公开答案**：spec 48/93 行要求每关结束（成功或失败）公开该关密码，但 LockpickView 根本没有 answer/答案 字段（`view keys` 见上）；成功时 `startStage()` 在同一 action 里立刻把 `lastGuess/lastGuessOk` 重置为 null，所以过关后 view 拿不到刚才答案（失败 3 次的场景同理，只有最终关成功未重置才留下 lastGuess）。[建议] 在视图加 lastRoundAnswer / stageResult 并在换关后保留展示。
- **[风险，未实证]** 同关多人同时提交正确解：action 无 stage token，先到 correct 同 action 内 `startStage()` 生成新 code；后到的旧答案可能拿去比新关 code → 被判错并扣新关 attemptsLeft（lead 也提醒了蓝发现的竞态）。我们按提示解出后等 1100ms 并先查 stageIndex；本局前后 attemptsLeft 均 3，未触发；无法实证。
- 证据文件：`orange-lockpick.log.jsonl`、`orange-lockpick-run.json`。

## 合作拆弹（defuse） 2026-12-24 20:49

- 结果：**持弹者=AI-蓝（p-dffee518）**，我是 crew；**4/4 模块拆完，win**，`outcome={result:"win",winnerIds:[蓝,橙,绿]}`，`strikes=0`（strikesAllowed=3），`lastEvent="拆弹成功"`(id5)；初始 deadline−now=299946ms（5 分钟），全程约 1.7s；errors=[]，invariant violations=0。
- 实际实例与蓝的操作（blue-defuse.log）：m1 wire [red,red,black,black]→cut 1；m2 sequence buttons [blue,white,yellow] light red（无同色）→press 2 黄、0 蓝、1 白（黄→蓝→白 ✓）；m3 code digits [8,9,9,6]→目标 7225→dial 7,2,2,5；m4 wire [yellow,white,yellow,yellow]（4根无红 → 第2根 = index1）→cut 1。solvedCount 0→1→2→3→4 与 modules[].solved 一致；lastEvent 依次「剪对了」「顺序按对了」「密码对了」「拆弹成功」。
- 裁剪：我全程 crew，modules 均 `hasDetailKey=false`、detail undefined（每个 transition 检查）；holder 的 detail 只在蓝视图。没有线索/照片类字段泄漏；strikes 始终 0。
- crew 越权探针：v314 收到后我（crew）发 `{type:"cut",wireIndex:0}`；arena 回 ok:true。v314 的 m1 wires=[red,red,black,black]，正确 index=1；即便被拿去打在之后的 m4（[yellow,white,yellow,yellow]，正确 index 1）也是错 index。若无权限校验就会 strikes 1；但 250ms 后状态 v318 strikes=0、solvedCount=2，蓝日志 v315–v323 strikes 始终 0 → **被静默忽略且不记失误**（期间蓝在并发操作，故不是 sameState，但按错误索引必记 strike，可判定拒绝）。
- **[bug] 大屏剪线手册表不完整，缺 4 条规则**：`src/views/party/DefuseView.tsx` Manual() 236–275 行只列 7 行（3根有/无红；4根恰1红/≥2红；5根最右黑/恰1红；6根无黄），缺：`4根无红→第2根`、`5根否则→第2根`、`6根恰1黄→第4根`、`6根≥2黄→第6根`。server `correctWireIndex` 和 spec 34–37 行是完整的；本局 m4 恰好就需要缺失的「4根无红→第2根」。crew 只按大屏手册无法解这类实例。
- **[疑问/缺失] sequence 进度不在视图**：`DefuseSequenceDetail` 只有 buttons/light，没有 progress；每次按对后 detail 完全不变（只 version+1），SequenceControl 也无进度显示 → 重连/刷新后 holder 不知道按到第几步（spec 有「重连恢复现场」）。本局未重连，未实际受害。
- [小] spec 87 行 DefuseView 列了 activeModuleId，实现 view 无此字段（本局未依赖）。
- 证据文件：`orange-defuse.log.jsonl`、`orange-defuse-run.json`（另有 `blue-defuse.log` 对照探针时间线/实例）。

## 键盘天空（skies） 2026-12-24 20:52

- 结果：3 轮结束 `ended`；**AI-蓝 7 > AI-橙 4 > AI-绿 1**，`outcome={result:"win",winnerIds:["p-dffee518"]}`（蓝）。
- r1 stage0：3 人都交 fixture（base64 长 1124）claim 7.008333333333333 → 全部 valid、同 time 7.00833；稳定序 place 蓝1/橙2/绿3，名次分 3/2/1（score 3/2/1），**末位绿淘汰**。
- r2 stage1 / r3 stage2：仅蓝、橙 active，均交同一 fixture、time=0.1 → replay null → `finished=true, invalid=true, time=null, progress=1`；place 蓝1/橙2（同组按进度同则稳定序），名次分各 +2/+1 → r2 后 5/3、r3 后 7/4；`hasValid=false` → **两轮都没有新淘汰**。
- 阶段：countdown 观测 deadline≈2959–2985ms（serverTime 间隔约 3.06–3.10s，含 tick 延迟）；race deadline≈119944–119985ms；result≈4939–4962ms（间隔约 5.04–5.27s）；round/stage 1→0, 2→1, 3→2；ended `deadline=null`。`you` 字段与 players 对应项一致；0 anomalies、errors=[]。我的 3 次 skies.finish 均 arena 回 ok（action 回显带 log）。
- 逐轮核对（脚本 roundChecks）：place 连续 1..n、score 增量 = activeCount−place+1、已淘汰者不得分、有 valid 时恰好淘汰最后一名、无 valid 时不淘汰 —— 3/3 scoringOk。
- **[bug/静态] 最终同分 tie-break 不是累计总用时**：`finish()` 的 `totalTime(entry)` 直接取 `entry.time`；但 `nextRound()` 对 active 把 `entry.time=null` 重置，entry 没有累计字段，所以并列时比较的是最后一轮 time（未完成/invalid 则 Infinity）而不是总用时（spec 54 行）。本局 7 vs 4 未触发；3 轮同分才会暴露。
- **[疑问/静态] `action()` 未校验 `action.round`**：`skies.finish` 带的 round 从不与当前 `this.round` 比较，race 阶段带任意 round 的 finish 都会被接受（只靠 phase 与 finished 防重）；本局均发当前 round，未实测错误 round。
- 未尝试为 stage1/2 生成有效日志（按 lead 指示同 fixture 得 invalid）。
- 证据文件：`orange-skies.log.jsonl`、`orange-skies-run.json`。

## 谁是卧底（undercover） 2026-12-24 20:54

- 结果：2 轮后 ended；我是平民，词「漫画」；**卧底是陪练1（f1,p-720f6c58），词「小说」，卧底胜**；`outcome={result:"win",winnerIds:["p-720f6c58"]}`。结束 reveal：蓝 civilian/漫画（alive）、橙 civilian/漫画（已出局）、绿 civilian/漫画（已出局）、陪练1 undercover/小说（alive）。
- 进程：r1 word(8s) → describe 顺序 橙→绿→陪练1→蓝（每人 deadline≈20s）→ vote(30s)；首投四人各1票平票 → runoff `runoffIds=[蓝,橙,绿,陪练1]`(15s) → tally(6s) 淘汰 AI-绿（civilian，公开词漫画）→ r2 直接 describe，顺序 陪练1→蓝→橙（绿出局者下一位=陪练1 ✓）→ vote → tally 淘汰 AI-橙（我，civilian/漫画）→ 存活蓝+陪练1且卧底在世 → ended（卧底胜）。我的投票：r1 vote 陪练1（卧底，投对）；r1 runoff 投绿（平民，错）；r2 vote 陪练1（对）。我两次描述「我的描述：用来看的故事书，一共2个字。」并各发 next。阶段 deadline 观测 word≈8s、describe≈20s、vote≈30s、runoff≈15s、tally≈6s；ended 的 deadline 是过期 tally deadline（-420ms，未清）。
- 隐私裁剪（结构检查）：14 个 transition 里，alive 玩家的 role/word 键均不存在，出局后/ended 才公开（allowed）；top-level 只有我的 myWord（出局后变 undefined，正常）；全程没有 f1 的卧底词「小说」提前出现在我的任何状态里；没见别人 myWord。**更正脚本自动告警**：脚本 raw-state 子串扫描报了 20 条 alive-word-leak（词「漫画」），是我自己的 myWord 也是蓝/绿的平民词（三名平民同词）导致的假阳性，不是泄漏——我是用 raw.includes(最终词) 扫的，把 top-level myWord 也算进去了。按键存在性/其他玩家词检查为 0 真违规。
- **[bug] `tally` 永远为空（票型从不公开）**：全部 14 个状态快照（vote/runoff/tally）里 `tally.length=0`，但实际已发生有票的结算：v359 `runoffIds` 为全部4人（首投四人各1票平票）；v362 `eliminated=AI-绿`；v369 `eliminated=AI-橙`。根因 server/games/undercover.ts resolve() 先算 this.tally 后，在三个分支（runoff / 淘汰 / 无人出局）都 `this.tally=[]` 再切到 `phase="tally"`，viewFor 只能返回空数组 → 玩家永远看不到得票数/票型（spec 的 tally / 统一揭晓）。建议保留本轮 tally 到 tally 结束（或 ended）。
- 其它：[建议] 上一轮 tally/runoffIds 残留（tally 本来就没值；runoffIds 只有 runoff 返回）；ended phase 的 deadline 仍是过期 tally deadline。均未影响规则。
- 证据文件：`orange-undercover.log.jsonl`、`orange-undercover-run.json`。

## 传画接龙（relay） 2026-12-24 20:55

- 结果：4 步 + 4×reveal + vote 全部走完到 `ended`。我的词「橙子」(c1 链主=我)。最终 `voteTally`: c0=2（owner AI-蓝）、c1=2（owner AI-橙）、c2=0、c3=0 → **按票数 c0/c1 并列，应共同获胜（result=draw,winnerIds=[蓝,橙]）**；但 getState 的 ended 视图没有 outcome 字段（见 bug）。
- 我的流程：write 发「橙子」→ step0 draw：prompt `{kind:word,text:橙子}`，stroke `o-s0` 3点 #111827 width6 + submit；step1 guess：prompt 是蓝画的一笔(b0s1,4点)，发 guess「太阳」；step2 draw：prompt `{kind:word,text:篮球}`，stroke `o-s2` 3点 + submit；step3 guess：prompt 蓝的 b2s1 一笔，guess「小猫」；vote 投 c0（AI-蓝链，不是自己的 c1）。
- 核对：4/4 `promptChecks` 与我最终拿到的 chains 中 stepIndex 对应节点（上一手）完全相等（word→word，guess→word，draw→draw）；write/step 阶段 view 无 `chains` 键、prompt 仅当前一手，reveal/vote/ended 才有 chains；无泄漏违规。step0/2 task=draw、step1/3 task=guess；deadline 观测 write≈60s、draw≈35s、guess≈20s、reveal 每条 2.5s（revealIndex 0→1→2→3→vote）、vote≈30s；4 条链节点 owner 顺序与我算的 (你的index−stepIndex) mod 4 相符。所有 action arena 回 ok；errors=[]。
- **[bug] RelayView.viewFor 从不返回 `outcome`**：ended 时 `getState().state.party` keys=gameId,phase,stepIndex,totalSteps,players,deadline,submittedIds,votedIds,revealIndex,chainCount,task,prompt,reveal,chains,voteTally —— **没有 outcome**（值为 undefined），我脚本 `outcome??null` 得 null。源码 `finishVote()` 已按 tally 计算并设置 this.outcome（本局应 `{result:"draw",winnerIds:["p-dffee518","p-d6b92b38"]}`），但 viewFor 的 base 和各分支 return 都没把 outcome 放进去；RelayView 类型里却有 outcome。玩家无法从协议拿到官方结果，只能自己从 voteTally 推。
- **[疑问/静态]** reveal 阶段第一帧（revealIndex=0）view 就包含全部 `chains`（不只当前 reveal 链），与 spec「按链逐条播放 2.5s」的节奏不完全一致（虽然所有步骤已结束，不算泄密）。vote 阶段 `voteTally` 实时可见（我投前已显示 c1:2）；spec 没要求匿名，记录供裁定。
- 证据文件：`orange-relay.log.jsonl`、`orange-relay-run.json`。

## 经典狼人杀（werewolf） 2026-12-24 21:00

- 身份：2号 AI-橙 = **女巫**（myTeam good）。最终 reveal：1 AI-蓝 wolf、2 AI-橙 witch、3 AI-绿 villager、4 陪练1 villager、5 陪练2 wolf、6 陪练3 seer。
- 结果：3 天 `ended`，**狼胜**，`outcome={result:"win",winnerIds:["p-dffee518","p-e6852895"]}`（蓝 + 陪练2）。结束时 aliveWolves2 / aliveGods1(仅预言家) / aliveVillagers0（两个村民皆死）→ 屠民；脚本 outcomeCheck ok。
- 过程：我加入时已是 d1 night/witch（之前狼刀已落在我身上，#2）：首夜可自救 → 我 save（save1→0）→ d1 dawn 无人死亡（平安夜）→ speech → vote → 平票 runoff（候选 #3,#5,#6）→ 再平 → 无人出局；d2 夜狼刀 #3 绿 → d2 遗言绿→speech→vote 我被 2 票放逐（tally：橙2、陪练1 1、陪练2 1、陪练3 1、蓝0）→ 我遗言；d3 夜狼刀 #4 陪练1 → dawn 死 #4 → 两村民全灭 → ended。我的投票 d1 vote/runoff 和 d2 vote 都投陪练2（why chat-accused）；d2 witch none。
- 验证：6 人局无守卫/猎人；实测夜间步骤 d2 wolf→witch→seer、d3（女巫死）wolf→seer；deadline 观测 night≈20s、dawn≈8s、speech≈30s、vote≈30s、runoff≈20s、lastWords≈30s；`privacyViolations=0`（ended 前无 players[].role / reveal / outcome；非女巫信息没入我视图，我 witch 视图无 seerResult/teammates；ended reveal 6 人齐全且与 outcome 一致）。
- **[观察] 聊天 RATE_LIMITED**：d2 speech say 成功（12:59:00.244），约 250ms 后 lastWords say（.493，arena 回 ok:true），.629 收到 server error `RATE_LIMITED「说慢一点」` → 第二条 chat 实际被限流丢弃（随后 next 成功）。快速连续阶段下遗言发言发不出；非 game.action 拒绝。
- **[疑问/静态，本局我非狼未实测] 「狼人手机能看到队友当前的选择」未实现**：WerewolfView 仅有 teammates 名单，无队友当前刀票/选择字段，protocol 也没有（spec 55 行）。
- **[观察] 平票进 runoff 时 tally 被清空**（v442 runoff tally=[]，只剩 runoffIds=[绿,陪练2,陪练3]），初投票型看不到；唯 d2 唯一放逐时 tally 正常有值。是否预期请裁定。
- 证据文件：`orange-werewolf.log.jsonl`、`orange-werewolf-run.json`。
