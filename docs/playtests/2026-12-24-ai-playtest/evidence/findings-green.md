# AI-绿 测试发现（green）

## 谁最可能（most-likely） 20:24

- 结果：**打完 8/8 题结束（无加赛），第 1 名**。最终 score：AI-绿(p-b4a988ee) 4、AI-蓝(p-dffee518) 3、AI-橙(p-d6b92b38) 1；
  `outcome = { result: "win", winnerIds: ["p-b4a988ee"] }`（state.party.phase = "ended", state.version = 50）。
  逐题：R1 蓝+1、R2 绿+1、R3 绿+1、R4 蓝+1、R5 橙+1、R6 绿+1、R7 蓝+1、R8 绿+1（每轮“得票最多者 +1”，逐轮与 tally 核验一致）。
- 过程（脚本 `green-most-likely.mjs`，日志 `green-most-likely-run.jsonl`，摘要 `green-most-likely-summary.json`）：
  - 8 个 question 阶段实测 4.01–4.40s（deadline 4000ms + ≤500ms tick 粒度），reveal 实测 6.94–7.39s（7000ms + tick 粒度）。
  - 3 名玩家每轮都在 vote 阶段内投票；全员投完立即提前进入 reveal（我投出 → state 反映约 84–91ms，整个 vote 阶段实测 92–278ms）。共发 8 次 `{type:"vote",targetId}`，全部被接受，`r.errors` 全程为空，未出现需要重试/被静默忽略的动作。
  - 匿名/裁剪：question 与 vote 阶段 `tally` 始终为 `[]`，仅在 reveal/ended 出现；`votedIds` 只表示“谁已投”（3 人全投后为 3 个 id），不含“投给谁”。视图字段仅 `gameId,phase,roundIndex,totalRounds,question,deadline,players,votedIds,tally,scores,outcome`，未见别人私密信息或多余字段。
  - 阶段推进：question → vote → reveal → 下一题……第 8 题 reveal 后 phase=ended，room.phase 仍为 playing（等房主 game.back 回大厅，属既有设计）；ended 后 15s 内未变。
  - **未发现影响本局流程/计分/匿名性的问题。**
- [疑问]（本局未触发，代码+测试审读）spec 015 写「全员弃权则本题无人得分，**直接下一题**」，但 `server/games/most-likely.ts:124-143` 的 reveal() 在全 0 票时仍进入 reveal 7s 显示全 0 再下一题；`tests/most-likely.test.ts:83-91` 也断言 reveal。需确认「直接下一题」是否只是“无人得分”的表述，不算本局发现的 bug。
- [bug]（本局未触发；代码路径确认，**未实际复现**，影响所有 party 游戏）party 玩家**断线重连**后，party 视图里的 connected 不会恢复：
  - 依据：`server/hub.ts:952` onClose 会调 `record.party?.setConnected(playerId,false)`；但 reconnect 分支 `server/hub.ts:555-558` 只对 game/uno/color/draw 调了 setConnected(true)，**漏了 `record.party?.setConnected(playerId,true)`**（也没有其它地方补）。
  - 后果：重连后 `room.players[].connected=true` 而 `party.players[].connected=false`（同一 state 自相矛盾）；`MostLikelyGame.connectedCount()` 少算该玩家 →「全员提交提前 reveal」按 2 人而不是 3 人触发，重连玩家若尚未投票会被提前结束投票而误弃权；其它 party 游戏同理。
  - 另：`server/hub.ts:566-579` leaveRoom 也漏了 `record.party?.setConnected(playerId,false)`，而 onClose 有调；玩家对局中主动 room.leave 后 `party.players` 仍保留其 connected=true 并计入 connectedCount → 该轮无法凑齐“全员投票”，只能等 20s 超时。
  - 建议：下一局安排一个可牺牲的陪练/filler 在 party 局进行中断线重连（或主动 leave）复现，并核对 `party.players[].connected` 与 `connectedCount`。
- [建议] ended 阶段的 `deadline` 仍是上一轮 reveal 已过期的时间戳（观测：`deadline - now = -117ms`），`votedIds/tally/scores` 保留最后一轮；不影响结算，但前端在 ended 若继续读 deadline 需注意。

## 两真一假（two-truths） 20:26

- 结果：**3 位主角全部轮完（AI-蓝 → AI-橙 → AI-绿），phase=ended**；最终 蓝 2 / 橙 2 / 绿 2，`outcome = { result: "draw", winnerIds: ["p-dffee518","p-d6b92b38","p-b4a988ee"] }`，`state.version = 68`。**但这是投票计分 bug 造成的假平局。**
- 过程：write 阶段我提交 3 句（2 真 1 假，均 5–40 字、互不相同）→ 版本 57→58，`submittedIds` 出现我；3 人交完立即进 vote（write 阶段实测 0.28s 提前结束）。之后 3 轮 vote/reveal：vote 30s、reveal 6s 正常（reveal 实测 5987–6072ms），每轮两名投票者都投了（`votedIds` 每轮 2 人），我当主角的 R3 正确未投票。全程 `errors` 为空。写入匿名正常：write 阶段 `lines=null`；vote 阶段 `reveal=null`、`lines` 公开。
- **[bug] 严重且已实际复现：two-truths 的投票 `index` 被 zod 校验剥掉，所有投票都按 `undefined` 计，猜对者永远不得分，主角按每个投票 +1。**
  - 实测证据（`.tmp/ai-playtest/agents/green-two-truths-run.jsonl`）：
    - R1（20:26:23，v60→61）：主体 AI-蓝 p-dffee518，`lieIndex=2`。我用 `{type:"vote", index:1}` 投票，arena 回 `{"ok":true,...,"action":{"type":"vote","index":1}}`，随后 reveal 被触发，`votedIds=["p-d6b92b38","p-b4a988ee"]`（2 人都投了）；但 `reveal={"lieIndex":2,"votes":[0,0,0],"subjectPoints":2,"correctIds":[]}`——我这张已被接受的 index=1 票没有出现在 `votes[1]`，`sum(votes)=0 ≠ votedIds.length=2`；分数 AI-蓝 0→2。
    - R2（20:26:29，v62→64）：主体 AI-橙 p-d6b92b38，`lieIndex=0`。我投 `{type:"vote", index:1}` 同样 ok；`votedIds=["p-dffee518","p-b4a988ee"]`，`reveal={"lieIndex":0,"votes":[0,0,0],"subjectPoints":2,"correctIds":[]}`，AI-橙 0→2。我投的是 1，`votes[1]` 仍是 0（若按 index 计应为 1）。
    - R3（20:26:35，v66→67）：主体是我（正确未投），蓝+橙投了，`votedIds` 2 人；`lieIndex=0` 对应展示的 `lines[0]="我昨晚熬夜看了三场足球比赛"`（正是我写的第 3 句假话，**打乱与 lieIndex 映射本身正确**）；`reveal={"lieIndex":0,"votes":[0,0,0],"subjectPoints":2,"correctIds":[]}`，我 0→2。
    - 结束（20:26:41，v68）：`scores=[蓝2,橙2,绿2]`，`outcome={result:"draw",winnerIds:[3人]}`。三轮 `votes` 全是 [0,0,0]、`correctIds` 全空、`subjectPoints` 恒为 2。
  - 根因（已用仓内 zod 验证）：`shared/protocol.ts:561-563` 定义 `TwoTruthsAction = { type:"vote"; index:number|null }`，但 `server/hub.ts:156-159` 的 `gameActionSchema` 里 `vote` 分支只有 `targetId`/`chainId`，**没有 `index`**；zod 3.24.1 对象默认 strip 未知字段（我实测 `{action:{type:"vote",index:0}}` 解析后为 `{action:{type:"vote"}}`）。`server/games/two-truths.ts:97-99` 拿到 `index=undefined`：`undefined !== null && (undefined<0 || undefined>2)` 为 false → 通过校验，`votes.set(voter, undefined)`；`revealNow`（165-170 行）`counts[undefined] += 1` 写到数组非下标属性（JSON 序列化后 `votes` 仍是 [0,0,0]），`undefined === lieIndex` 为 false → 所有投票都走 `subjectPoints += 1`，`correctIds` 永远空。**协议里合法的 index 被静默丢弃，不报错。**
  - 最小复现：任意 two-truths vote 阶段，非主角发 `{type:"vote",index:<正确的 lieIndex>}`（可从上一轮/自身当主角时核对），服务端接受并推进；下一 state 的 `reveal.correctIds` 不含投票者、`votes` 不增加、反而 `subjectPoints` +1。修复方向：给 hub 的 `vote` zod 分支补 `index: z.number().int().min(0).max(2).nullable().optional()`（或按游戏分开校验）；引擎也应把 undefined 视为非法而不是默认假话。
- [建议/低] spec 017 接口写 `TwoTruthsView` 有 `votedCount`，实际 view 是 `votedIds: string[]`（UI `TwoTruthsView.tsx:66` 用 `votedIds.length`）；只是文档命名漂移，不影响本局。

## 同一秒（sync-tap） 20:31

- 结果：**12/12 关一次通过，全队 win，3 条命全留**。`outcome = { result: "win", winnerIds: [blue,orange,green] }`，`state.version = 145`，`level=12, thresholdMs=55, deltaMs=8, livesLeft=3, lastError=null`。随后 lead 已经 game.back 回大厅（version 149）。
- 逐关 `deltaMs`：4,2,3,4,9,4,3,2,6,3,8,8 ms，对应阈值 300,260,220,190,160,135,115,100,85,75,65,55 全部 ≤ 阈值；`thresholdMs` 逐关正确、过关 level+1、lives 始终 3。全程 `errors` 为空，脚本核对 `deltaMs == max(taps[].ms)`、`taps[].ms` 极差与我的实际发送一致，自检 0 anomalies。
- 我的 12 次 tap 都按同一 `deadline` 计算 `target=deadline-700`（sleep 到前 ~25ms 再忙等），`sentAt` 与 target 偏差 0.04–0.95ms、距 deadline 699.05–699.96ms；全部被接受。countdown 实测 3000–3368ms、ready 实测约 1.50–1.56s、result 3s 均正常推进；第 12 关直接 ended。
- 失误/重试/掉线分支本局未触发（全胜无失误、无掉线），未实测到。
- **[bug] window 阶段把随机等待并进了窗口：`phase=window` 时真正的窗口还没开，而且此时 tap 会被接受、不会判 early。**
  - 代码：`server/games/sync-tap.ts:96-101` ready 到期时 `extra=Math.random()*2500; phase="window"; phaseEndsAt=now+extra+2000`；`action()`（73-87 行）在 window 分支只看 `this.phase==="window"`，没有判断 now 是否已到实际开放时刻。按 spec 018 步骤 2「随机等待 1.5–4 秒（不显示剩余时间）」之后步骤 3 才同时出现「按」并开放 2 秒窗口——随机等待期间应按是抢跑。
  - 实测证据：12 个 window 阶段刚到达时 `deadline-now` 为 2084–4388ms（应为 ~2000ms）；其中 11/12 次 `openAt=deadline-2000` 还在未来，`openInMs` = 1921, 530, 1913, 194, 1811, 1569, 861, 2388, 537, 1349, 1410（第 4 关 84ms 是轮询晚到）。此时 state 已是 `phase:"window"`，UI `SyncTapView.tsx:9,148-155` 已显示「按！还剩 3.9s」且按钮可点；但距离真正窗口开放最多还有约 2.4s。
  - 后果：玩家一看到 window 就按，服务器会当有效 tap 接受（不 early、不扣命）；「随机等待 + 窗口前抢跑」规则实际失效，window 从 2s 变成随机 2–4.5s。我没有故意提前按（会害全队扣命），以上由实测 state 时间 + 代码路径确认。最小复现：等到 `phase=window` 且 `deadline-now>2000` 时立即 `{type:"tap"}`，观察不扣命且 taps 出现自己。
  - 修复方向：ready 的随机等待应延迟进入 window（ready 阶段 deadline 设随机 1.5–4s），window 只开放 2s；或 action 内比较 now 与开窗时刻，提前按判 early。
- [bug 候选，本局未触发/未复现] 非参赛者（大屏「裁判席」）在 countdown/ready 发 tap 会直接扣全队的命：`sync-tap.ts:73-81` 的 phase≠window 分支先 `return this.fail(now,"early")`，之后 82 行才检查 `players.some(...)`；`hub.gameAction`（hub.ts:868-875）只校验 room.phase==playing，不校验 conn.playerId 的 role。window 阶段大屏 tap 会被 players.some 拒绝，但 early 分支在成员校验之前。建议把成员/角色校验提前。
- [疑问，本局未触发] spec 异常表写「在线不足 2 人时本局结束」，但 `sync-tap.ts` 的 `setConnected` 只改 connected；tick/action 中没有 `connectedCount()<2` 就结束的检查（connectedCount 只是 `Math.max(1, ...)`）。

## 一起 UNO（uno） 20:33

- 结果：**AI-橙 获胜**（`winnerId=p-d6b92b38`，v234），最终手牌数 蓝3 / 橙0 / 绿3；打完 83 个 version 增量（v151→234，约 5.4s），AI-绿 28 次动作（21 play + 7 draw）全部被接受，`errors` 空，脚本自检 0 anomalies。期间 AI-橙 手牌归零时 `phase=ended`、`lastEvent="AI-橙 打完手牌，获胜！"`，winner 的 handCount=0，均正确。
- 核对过的正常项：开局 3 人各 7 张（21）+ 公开顶牌 blue8 + drawCount 86 守恒；非我回合 `playableIds=[]、mustDraw=false`；我的 `hand` 只有本人牌（长度=self handCount），`playableIds` 与我按当前色/顶牌重算的合法集合完全一致（0 不一致）；出牌后 hand/handCount -1、discardTop/currentColor 正确；wild4 选蓝色后蓝队 +4 且跳过蓝（v166→168：蓝 3→7、turn 经过橙）；draw2 使下家 +2 并跳过（如 v161→163 蓝打 G+2：橙 3→5、轮转跳过橙到绿；v178→180 蓝打 Y+2：橙 8→10 后回到我）；reverse 两次翻转 direction（v171→173：蓝打红 reverse，direction 1→-1；v173→175：我打蓝 reverse，direction -1→1）；skip 跳过下家（v185→187 橙打 Yskip→绿被跳过，轮转经蓝）；摸牌后 mustDraw 只有刚摸的牌可出（v165→166 摸到 c108 wild4，`playableIds=["c108"], mustDraw=true`；我打出它；v194→195、v198→199 同）；摸到不可出的牌自动轮转。
- [bug-minor 视图] `lastEvent` 里的“打出/摸过/选择不出”被随后的 `emitNextTurn` 立刻覆盖（uno.ts:136-138, 149-165, 221-238）：本局 50 个 STATE 里 `lastEvent.text` 只出现过「开局…」「轮到 X」「X 摸了一张，可以出」「X 打完手牌，获胜！」，从未出现「X 打出 …」。UI `UnoView.tsx:142` 只显示 lastEvent.text，所以玩家看不到谁打了什么牌（只能自己看 discardTop），"摸了一张，过"/"选择不出"也永远看不到。建议 emit 分“动作事件”和“轮到”两个字段或不要覆盖。
- 说明：state 轮询 80ms 且三家动作极快，我的 28 次动作中 25 次的下一 state 已含 2–3 个 version 增量（他人已接续行动），脚本对这些跳版只做了状态合法性检查（0 anomaly）、未能逐条做严格的单步转移断言；对每条单步增量脚本做了通用转移校验（0 anomaly），状态时间线与规则一致。未发现计分/发的牌/胜负错误。

## 一愚惊人（yiyu） 20:35

- 结果：**6 回合，青队 A 2 : 橙队 B 3，橙队先到 targetScore=3 获胜**（`phase=ended, winnerTeam="B"`，v262）。得分：R3 act、描述者=我（词 猫头鹰），我发线索「提示：夜、眼睛、羽毛、树、鸟」→ AI-蓝 在聊天里秒猜「猫头鹰」→ 我 `correct`，A+1；R5 rush、描述者=蓝（词 七上八下）→ 我 `{type:"guess",text:"七上八下"}` 答对（`winnerName="AI-绿"`），A+1。B 得分：R2 talk/粽子、R4 lip/雨伞、R6 lip/迟到，均为描述者橙 `correct`（橙是 B 队唯一成员）。R1 rush（描述者蓝，词 游泳池）无人答对，蓝 skip，0-0。第 6 回合正确后直接 ended（无 reveal）。
- 核对正常：所有非描述者回合 `turn.word` 字段缺失（wordFieldPresent=false，无泄漏）；描述者 R3 能看到 word、reveal/ended 后公开；分队 A=蓝+绿、B=橙；回合队伍严格 A,B,A,B,A,B；A 队描述者 蓝→绿→蓝，B 恒为橙；mode 序列 rush,talk,act,lip,rush,lip 无连续重复；每回合 deadline-now ≈ 19.92–19.99s（roundSeconds=20）；每次 correct 恰好所属队 +1（R1 skip 不加分），达到 3 分立即 ended；R5 rush `guesses` 正确记录 `{text:"七上八下",ok:true}`、winnerName；全程 errors=0、脚本自检 anomalies=0。
- [说明] “correct 只对描述者生效”由代码核对（yiyu.ts:130-137 canScore 只看 describerId 或未参赛 hostId）；本局未发非法 correct 实测。R5 抢答答对者与描述者同属 A 队，跨队归属（winnerId 的 team 计分，yiyu.ts:279-283）本局没有样本。
- [疑问/轻] R1 rush 回合描述者蓝在剩 ~3.07s 时把 result 置为 "skip"（lastEvent「跳过了这个词」）；yiyu.ts:130-137 对 correct/skip 不区分 mode，描述者在抢答回合也能 skip。spec 未明确禁止，仅记录。
- 本局未发现服务端 bug。

## 你画我猜（draw） 20:42

- 结果：3 轮（画手 蓝→橙→绿）打完，**AI-蓝 获胜**：蓝 9 分 / 30401ms；橙 6 分 / 60316ms；绿 5 分 / 62773ms。`ended` v278，`lastEvent="AI-蓝 获胜！"`。
- 计分/用时核对（全部正确）：
  - R1 画手蓝，词「蜡烛」：仅我猜对（第 1 位 +5，timeMs 2773）；橙没猜，等到 30s 超时 → `result.allCorrect=false, drawerPoints=1`，蓝 +1。R1 后 蓝1/橙0/绿5，timeMs 蓝30000/橙30000/绿2773。
  - R2 画手橙，词「灯泡」：蓝在开局约 68ms 即猜对（+5，timeMs+68）；我已看到 correctGuessers=[蓝] 故不再猜，等超时 → allCorrect=false, drawerPoints=1，橙 +1。R2 后 蓝6/橙1/绿5，timeMs 蓝30068/橙60000/绿32773。
  - R3 画手我，词「披萨」：我发 1 笔合法 stroke（id green-r3-1，8 点，#111827，宽 6），聊天「答案就是：披萨」；橙 316ms 先猜对 +5、蓝 333ms 再猜对 +3 → 全员猜对提前 reveal，`allCorrect=true, drawerPoints=0`；蓝 +3→9、橙 +5→6、我 0；timeMs 蓝30401/橙60316/绿62773。最终按 总分→timeMs 排序冠军=蓝（lastEvent 一致）。
- 正常项：draw 阶段非画手 `word` 字段缺省（R1/R2 wordFieldPresent=false），画手 R3 看到「披萨」，reveal/ended 公开；每轮 strokes/guesses/correctGuessers 重置，reveal 时 `strokes` 含本轮笔迹；getLog 收到 5 条 draw.delta（蓝 2 条 b1s1、橙 2 条 orange-2-a、我 1 条 8 点），`clear` 未触发；猜对/猜错 guesses 记录正常（本局只有猜对）。
- **[bug-minor/视图] ended 的 `state.draw` 没有 `winnerId` 字段**：`DrawGame` 有 winnerId（draw.ts:78 属性、328 行 finish() 设置），但 `viewFor`（229-261）与 `shared/protocol.ts` 的 `DrawView`（303-321）都没有输出它。实测 ended state `winnerIdFieldPresent=false`，只能按 scores 的 score→timeMs 自己排序（得 AI-蓝，与 lastEvent 一致）；UI `DrawView.tsx:509` 也是自己排序算冠军。lead 列的字段含 winnerId，客户端若读 `state.draw.winnerId` 为 undefined。建议 viewFor/DrawView 补 winnerId。
- 说明：脚本日志里的 4 条 anomaly 是我脚本的误报——第 2 轮我第一次 getState 已晚于开局约 132ms（蓝已凭橙的聊天线索猜对），把含蓝动作的 state 当成了 round2 起点，才报 strokes/correctGuessers 非空和 score-delta 偏差。按快照重算 R2：蓝 1→6（+5）、橙 0→1（超时画手 +1）、绿不变，完全一致，非服务端 bug。

## 拍颜色（color） 20:44

- 结果：3 轮打完，**AI-绿 第 1（274.6 分）**；橙 269.6，蓝 259.5。ended v296，`winnerId=p-b4a988ee`，`lastEvent="AI-绿 总分最高，获胜！"`。
- 各轮（目标 / rgb → distance → points）：
  - R1 樱花粉 #FFB7C5：三人 rgb 都是 (255,183,197) → distance 0、points 100（完全命中=100 验证；三人并列 100）；全部提交后 ~3.0s 提前 reveal（蓝提交较慢）。
  - R2 珊瑚橙 #FF7F50：我 (255,119,90) 8.3→91.7；蓝 (255,111,89) 11.8→88.2；橙 (237,139,87) 13.3→86.7。累计 绿191.7/蓝188.2/橙186.7；三人提交后 200ms 提前 reveal。
  - R3 葡萄紫 #8B5CF6：橙 (164,72,255) 17.1→82.9；我 (125,108,235) 17.1→82.9；蓝 (105,116,228) 28.7→71.3。累计 绿274.6/橙269.6/蓝259.5。三人提交后 246ms reveal，9s 后 ended。
- 核对：3 个目标不重复；每轮 deadline-now≈39.75–39.95s（40s 规则）；每轮都因全员提交提前 reveal；results 按 distance 升序（R3 橙/我显示同为 17.1，按服务端未取整距离排序橙在前）；我用镜像 Lab 公式复算所有 distance/points，误差≤0.05 内全部一致（0 公式 anomaly）；score=上轮累计+points 逐项一致；**我的每条 result hasPhoto=false，整个 state.color JSON 不含 data:image，无照片泄漏**；ended 时 winnerId=最高分者正确。error 0。
- [bug 候选，本局未触发] `color.ts:136-158` 的 `action()` 不检查 `now < deadline`（对比 draw.ts:181 有检查），只靠 tick 在 deadline 后 resolve；在 500ms tick 下，deadline 之后到下一次 tick 之前（最多约 0.5s）的 shoot 仍可能被接受并计分。仅代码审读，未实际抢发。
- [疑问] 最终总分并列时 spec 未定义 tie-break；`finish()` 用 `sort((a,b)=>b.score-a.score)[0]`（稳定排序⇒同分时座位靠前者当 winnerId）。本局最终无并列，未观测到歧义。
- 说明：脚本的 3 条 anomaly `submitted-flag-not-reset-at-round-start` 是误报：每轮首次 poll 已比真实 startRound 晚约 57–110ms，其他人已提交（R1 橙已提交、R2/R3 蓝橙都已提交）。状态里我自己的 submitted=false，且 reset 由 startRound 代码保证（color.ts:211），不是服务端 bug。

## 协作开锁（lockpick） 20:46

- 结果：**5 关全过，全队 win**，`outcome={result:"win",winnerIds:[蓝,橙,绿]}`, `solvedCount=5, stageIndex=5, attemptsLeft=3, lastGuess=[8,6,8,9], lastGuessOk=true`，v308。总耗时约 40s（deadline=1798117087988 即开局+720s，结束还剩 ~680s）。
- 通关密码（全 6 条线索枚举唯一解）：R1 3351、R2 7297、R3 4845、R4 4290、R5 8689。每关 3 人各 2 条线索，从 state.party.clues 只拿到自己的 2 条；另外 4 条只来自 chat（蓝/橙按「关卡N线索：…」发出），party JSON 中未出现别人线索原文（无泄漏）；线索数/答案唯一性用 0000–9999 枚举核对（每关唯一解；R3 用测试脚本核对 6 条线索仅 4845）。新 stage 后 attemptsLeft 复位 3、lastGuess 清空、solvedCount 与 stageIndex 正确递增；R4/R5 都是别人先提交、我按约定等 1.6s 期间 stage 已推进所以没重复提交。solvedCount=5 时 ended + outcome win 正确，winnerIds 全 3 人。
- **[bug] spec 的「每关结束时公开该关答案（成功或失败都公开）」未实现**：`LockpickView`（shared/protocol.ts:646-660）与 `viewFor`（lockpick.ts:138-153）都没有 answer/code 字段；成功/失败后都立即 `startStage()` 把 lastGuess/lastGuessOk/clues 全重置。实测每关进下一关时 `answerFieldInView=false`、viewKeys 无任何答案字段（如 R4 knownCode=4290、R5=8689 都无处展示）。建议在进入下一关/end 前把上一关 code 放进 view（如 lastAnswer）。
- [说明-我的脚本 bug，非服务端] 第 3 关我把「第 2 位比第 1 位大 4」解析方向写反，解出 4045 并提交→服务端判错，attemptsLeft 3→2（这是全局唯一一次错误提交）；随后用其他 6 条线索求出 4845。修正解析并重启脚本后，别人先提交 4845 进入 R4，R4/R5 也由别人提交，最终仍 win。该次扣次数不是 server bug。
- [疑问/设计] spec 写「两人几乎同时提交时…后到的判为已结算」，但服务端没有「已结算」概念：猜对后同一 action 内 `startStage()`，若另一人几乎同时提交旧关正确答案，会拿旧数字与新关 code 比较→判错并扣新关 attemptsLeft（蓝也发现了此竞态）。本局因为大家等 1.6s 检查 stageIndex，未实际触发（每次成功进下一关 attemptsLeft 都是 3）。
- 其他：deadline 全程不变；5 关过程中未卡死/无 errors 泄漏。旧脚本日志里的 anomalies（no-candidate、solved-code-rejected）均由上述解析 bug 造成。

## 合作拆弹（defuse） 20:45

- 结果：**AI-蓝 持弹，4 模块全解，全队 win**：`strikes=0/3, solvedCount=4, lastEvent="拆弹成功"`，`outcome={result:"win",winnerIds:[蓝,橙,绿]}`，v323；deadline 1798116846241（开局+300s）。本局我的角色是 `crew`（holderId=p-dffee518）。模块类型 m1 wire / m2 sequence / m3 code / **m4 wire（wire 重复）**。
- 说明：我脚本写好启动时本局已 ended（只记录到 ended state）。从 arena log（/api/log green）看到 v314→323 共 9 次 room.state 更新、约 0.7s 内完成：恰好等于最少动作数 wire 1 + sequence 3 + code 4 + wire 1 = 9；strikes 全程 0；lastEvent id=5（4 次 solved + finish）。crew 视图 4 个已解模块均无 detail（隐私裁剪正常）。
- **[bug] 剪线手册漏规则**：`src/components/DefuseManual.tsx` 并不存在，手册内联在 `src/views/party/DefuseView.tsx:222-291`。Manual 表相对 server `correctWireIndex`（defuse.ts:44-61）缺 4 个分支：4根无红→第2根；5根「否则」→第2根；6根恰好1黄→第4根；6根否则→第6根。UI 上遇到这些线色按手册无法得出答案；表头还写「规则从下往左数 1 2 3…」疑似方向笔误。spec 019 要求手册能喊明白，此表不完整。
- **[bug] 同类型多模块时操作串台**：cut/press/dial 动作都没有 moduleId，服务端一律作用于「该类型第一个未解模块」（defuse.ts:128-174 的 find）；而 HolderBoard 对所有未解模块都渲染可操作控件（DefuseView.tsx:112-136）。本局有两个 wire（m1、m4）：在 m4 的 control 上传 wireIndex 会拿去切 **m1** 的 wires，可能误剪扣 strike；sequence/code 出现两个时同理。本局 holder 实际 9 步零失误（应该按类型顺序操作了第一个），竞态未触发，但该 UI/协议缺口可复现。
- [疑问/设计] protocol/view 无 spec 接口列出的 activeModuleId；sequence detail 仅 buttons+light，server 内部 progress 不暴露（每次正确 press 后 state 不变、无 progress）→ 客户端刷新/断线重连后无法知道已按到第几位，只能靠记忆，和「断线重连恢复现场」有张力。
- 说明：本局开局期间 getChat 里 defuse-era 消息数 0（holder 未发送 detail/chat）；我作为 crew 没收到结构化 detail，加上启动已晚，**未实测「crew 发操作被静默忽略且不记失误」**（只能代码核对 defuse.ts:125-126：先判 phase 再判 holder，crew action 直接 return false，不触发 strike）。

## 键盘天空（skies） 20:46

- 结果：3 轮打完，**AI-蓝 冠军**（`outcome={result:"win",winnerIds:["p-dffee518"]}`）；最终 蓝7 / 橙4 / 绿1。R1 三人同用 fixture(stage0) 有效同速 7.008333s：蓝 place1 +3、橙 place2 +2、绿 place3 +1 → **AI-绿 末位淘汰**；R2/R3 只剩蓝/橙 active，两人都发 `{round,time:0.1,log:fixture}` → `replay=null → invalid`（finished=true, progress=1, time=null），place 1/2 各给蓝+2/橙+1；`hasValid=false` → 都没有淘汰；3 轮后 ended，最高分蓝胜。全程 errors 0、脚本自检 anomalies 0。
- 正常核对：stage 0/1/2 = Pistachio pines(36)/Cocoa crossing(44)/Winding wafers(48)；countdown≈3.0–3.1s、result≈5.0–5.2s、race deadline = startedAt+120000；R1 3 人 valid(progress=1,time=7.008333)；R2/R3 active 2 人 invalid(true)、no elimination；scores 3/2/1 → 5/3/1 → 7/4/1；outcome 与 active 最高分一致。被淘汰的我在 R2 race 也发了 finish，状态显示未生效（绿色仍 invalid=false、time 仍是 7.008333），淘汰者确实被拒（忽略）。
- [bug] spec「并列则比较总用时」未实现：`finish()` 的 totalTime 用 `entry.time`（单轮用时）；`nextRound()` 把 active 的 `time=null`（skies.ts:305），没有累计总用时字段（skies.ts:342-345）。本局最终分未并列没触发；若同分，第三轮 invalid 者 time=null → Infinity，无法按总用时比较。
- [疑问] 第 1 轮三人 valid 且用时完全相等（7.008333）仍被稳定排序成 place 1/2/3，并按 players 顺序（蓝/橙/绿）把 place3 的 AI-绿淘汰；spec 只说完成者按用时升序、每轮末位淘汰，未说同速如何处理 → 同成绩下座位靠后者出局（与 lead 预期一致，仅记录规则歧义）。
- [疑问] nextRound 只重置 active：被淘汰的绿在 R2/R3 的 players/you 里仍保留 R1 的 place=3, progress=1, finished=true, time=7.008333, invalid=false（而 active 是 0/null/false），视图里“当前轮”的淘汰者字段是旧值，可能误导 UI；属可见性/语义问题。
- 说明：R3 的 active 两人在 race 开始后瞬间 finish→settle，race 阶段 <80ms，我的 80ms 轮询从 countdown 直接看到 result，没来得及发 R3 finish（已淘汰，不影响）。R1 我因启动慢，第一次看到时已是 race 且蓝橙已 finished；我那次 finish 有效、为 valid。

## 谁是卧底（undercover） 20:53

- 结果：**陪练1（p-720f6c58）是卧底，卧底胜**，`outcome={result:"win",winnerIds:["p-720f6c58"]}`。我是平民，`myWord=漫画`（卧底词「小说」）。R1：word 8s → describe 顺序 橙→绿→陪练1→蓝（每人 say 后 next）→ vote 4 人各 1 票 → `runoffIds` 全员 4 人 → runoff 后 **AI-绿被投出**（公开 role=civilian word=漫画）→ tally 6s → R2（从出局者下一位陪练1 开始：陪练1→蓝→橙）→ vote 后 **AI-橙被投出**（civilian, 漫画）→ 剩余 alive 2（蓝 平民 + 陪练1 卧底）→ 卧底胜 ended。全程 errors 0、自检 anomalies 0。
- 流程/隐私核对：word→describe→vote→runoff→tally→下一轮→ended 阶段推进正确；四轮描述/next、投票 all-voted 提前结算、runoff 只剩平票者；R2 起始 speaker 确是上轮出局者下一位；alive≤2 且有卧底时立即 ended，winnerIds 只含卧底正确。**非 ended 时所有 alive 玩家的 role/word 字段都是 undefined（无泄漏），myWord 只有本人有；我出局后 myWord 变 undefined，players 我的行与 eliminated 才公开 role=civilian/word=漫画；ended 后 4 人 role/word 全部公开（蓝/橙/绿 平民 漫画，陪练1 卧底 小说）。** view 无多余字段。
- **[bug] `tally` 永远为空 → 票型不可见**：`undercover.ts:195-247` 的 resolve() 先写 tally，但同一个 action 内立刻 `this.tally=[]` 并 `votes.clear()`（唯一最高→进 tally 阶段前清空；平票→进 runoff 前清空；无 leader→endRound 前清空），广播时票数已经没了。实测 state：v362 phase=tally 时 `tally=[], votedIds=[]`（同 state eliminated=绿）；v369 tally 同样 `tally=[]`；整个游戏所有 STATE 的 tally 都是 []。UI `UndercoverView.tsx:142-156` 的 TallyList 读 view.tally → 永远没有票型可显示；spec「大屏显示票型、揭晓票型」未实现。给 `eliminated` 的 role/word 正常，但得票数无法查看。
- [说明] R1 四人各 1 票、best=1 → runoffIds=全部 4 个 alive（符合规则，不是 bug）。我的随机/哈希投票在 R1 投橙、runoff 投蓝；随后绿被投出。

## 传画接龙（relay） 20:55

- 结果：4 步（write→step0 draw→step1 guess→step2 draw→step3 guess→reveal×4→vote）全部走完到 ended（v415）。各链：c0 蓝(太阳)→蓝画→橙猜「太阳」→绿画→陪练1猜「太阳」；c1 橙(橙子)→橙画→绿猜「太阳」→陪练1画→蓝猜「小猫」；c2 绿(太阳)→绿画→陪练1猜「小猫」→蓝画→橙猜「小猫」；c3 陪练1(月亮)→陪练1画→蓝猜「篮球」→橙画→绿猜「。。。」。最终 `voteTally`: c0=2, c1=2, c2=0, c3=0 → 按规则 c0(蓝) 与 c1(橙) 并列最高，应为 draw / winnerIds=[蓝,橙]。
- **★[bug] `outcome` 字段从未出现在 RelayView（含 ended）**：整个游戏所有 STATE 的 keys 都没有 outcome，ended state 的 keys 为 `[gameId,phase,stepIndex,totalSteps,players,deadline,submittedIds,votedIds,revealIndex,chainCount,task,prompt,reveal,chains,voteTally]`，`p.outcome` 为 undefined。`relay.ts` viewFor(60-119) 的所有 return 都没带 outcome（base 也没），虽然 finishVote(331-334) 设置了 this.outcome；`RelayView` 类型确实有 `outcome?: GameOutcome`。UI `RelayView.tsx:31-48` `<PartyEnded outcome={view.outcome}>` 拿到 undefined → 客户端无法从协议得到谁赢，只能用 voteTally/chains 自己算。实测预期 outcome={result:"draw",winnerIds:[蓝,橙]}，实际 undefined（脚本记了2条 OUTCOME anomaly）。
- 正常项：write→step→reveal→vote→ended 推进正确；write 全交完立即 step（~140ms）；step0/1/2/3 的 task/prompt 正确（step0 prompt=own word；step1/3 prompt=draw、step2 prompt=word）；step 阶段 **无 chains 字段**（只给本人 prompt，不泄漏别的链），reveal 阶段才有全链；每步 `submittedIds`、stepIndex 正确；revealIndex 0..3 每次约 2.5s 后刷新；vote 4 人全投后立即 ended；voteTally 统计正确（2/2/0/0）。
- **[bug] 非法笔迹坐标导致 fatal 断线而不是被拒绝**：我在 step2 合法 stroke 之后发 `{type:"stroke",strokeId:"g-bad-coord",points:[{x:1.5,y:0.5}],color:"#111827",width:6,start:true}` 做边界试探。服务端回 `PROTOCOL_ERROR「无法解析的消息（game.action）」fatal:true`（t=1798116949734）并关闭 WS；紧接着的 submit 收到 503（arena POST /api/action/green -> 503），等 arena 自动重连后 SUBMIT_RETRY 才成功（v402→v406）。即 zod 的 min/max 使一个越界点直接 fatal 断线，丢掉正在进行的动作；spec 期望的是按笔迹校验拒绝/丢弃该点而不是断连接。
- **[bug] 猜词纯标点未被拒绝**：spec 014 写「服务端去掉首尾空白后校验，纯标点视为无效」，但 step3 我发 `{type:"guess",text:"。。。"}` 被接受（下一 state phase=reveal，c3 末节点 `text:"。。。", timeout:false`；v406→407）。relay.ts:152-161 只检查 trim 后长度 1–20，无纯标点判断。
- [疑问/minor] spec「投票可弃权；全员弃权无胜者」但 `RelayAction.vote.chainId` 必填、服务端只接受存在的 chainId（relay.ts:163-172），没有 null/缺失弃权路径 → 弃权及「无人获奖」分支不可达。

## 经典狼人杀（werewolf） 20:57

- 结果：**狼人胜**，`outcome={result:"win",winnerIds:["p-dffee518","p-e6852895"]}`（v468, day3）。6 人身份（ended reveal）：1 AI-蓝=wolf、2 AI-橙=witch、**3 AI-绿=平民（我）**、4 陪练1=villager、5 陪练2=wolf、6 陪练3=seer。**我在第 2 天夜里被狼刀出局**（dawn day2 deaths=[#3 AI-绿]），留遗言后继续观战；第 2 天白天投票放逐 #2 橙（witch，tally 2 票）；第 3 天夜里 #4 陪练1 被刀，存活只剩 #1狼/#5狼/#6预言家，平民全灭（#3、#4 均死）→ 屠民，黎明直接 ended，`winnerIds=[蓝,陪练2]` 正确。
- 过程核对（脚本全程轮询成功、errors 0）：Night1 我们只看到 nightStep witch→seer（wolf 步被 100ms 轮询错过），dawn deaths=[] 平安夜（女巫救）；Day1 先有发言/next 若干（我发言「我是平民。我怀疑 5 号。」+next）；vote 后进 runoff，runoffIds=[#3,#5,#6] 三方平票，runoff 仍平 → 无人出局直接 night2；Night2 wolf→seer（女巫步漏采）→ dawn deaths=[#3] 我被刀；lastWords 轮到我（speakerId=我）→ 我 say 后 next → speech（从死者下一位 #4 开始，观察到的顺序 #5→#6→#2 与之相容）→ vote 唯一最高 #2 出局 → lastWords #2 → Deep night3 → wolf→seer → dawn deaths=[#4] → ended（与屠民一致）。阶段/期限 20s/8s/30s/20s 均符合。
- 裁剪核对：整个过程中我是 villager，view 里 `teammates` / `witch` / `seerResult` / `guardHistory` 全部没有出现（未泄漏）；`players[].role/reveal` 直到 phase=ended 才出现，之前任何 state 都没有 role；ended reveal 6 人身份与 players 一致。所有 state keys 与 WerewolfView 一致，无多余字段。
- 说明：脚本唯一 anomaly `dead-player-in-votedIds`（day2 橙被放逐进入 lastWords 后 votedIds 仍包含刚出局的橙 + tally 仍保留）→ 这是保留本次投票记录的预期表现，不是服务端 bug。
- [疑问/功能缺失] spec 021 夜间狼人段写「狼人手机能看到队友当前的选择，方便统一」，但 WerewolfView/viewFor 没有任何 wolfVotes / 队友选择字段，狼看不到队友当前刀谁（只能看到 teammates 名单）。本局我不是狼、无法实测观感，纯代码对照。
- 其余未发现服务端 bug。
