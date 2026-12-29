# findings · AI-蓝

## 谁最可能 20:24

- 结果：负，第 2 名（8/8 题打完，无加赛）。最终分数 AI-绿 4 > AI-蓝 3 > AI-橙 1；`outcome = {"result":"win","winnerIds":["p-b4a988ee"]}`（AI-绿）。我（p-dffee518）8 轮各投 1 票、无弃权、未投自己、均被计入（每轮 reveal 的 votedIds 含我，票型与我的投票目标一致）。
- 发现：游戏流程 / 计分 / 视图未发现问题。仅 1 条文档路径小问题：
  - [建议] `specs/015-most-likely.md:6`（关联/实现指向）写的 `src/views/MostLikelyView.tsx` 不存在；实际文件是 `src/views/party/MostLikelyView.tsx`（由 `src/views/party/PartyGameView.tsx` 的 `case "most-likely"` 路由）。不影响玩法，仅是 spec 引用路径过时。
- 证据（2026-12-24 本地 20:22:09–20:23:40，房间 9QVL，我 p-dffee518）：
  - 阶段：8 轮均为 `question → vote → reveal → 下一题`，第 8 轮 reveal 后进 `ended`（state.version v10→v50，共 25 次阶段变化，单调）。
  - 倒计时：首次观测到的 `deadline-now`：question 3906–3985ms（应 4000），vote 19907–19969ms（应 20000），reveal 6910–6959ms（应 7000）；每轮第 3 人投票后 90–280ms 进入 reveal（符合「全员提交提前揭晓」）；误差为 tick 粒度（~0.4s 以内）。
  - 计分：逐轮用「上一轮 scores + 本轮 tally 最高票者（并列全加）」算期望，与实际 reveal 后 `scores` 完全一致（8/8）；总分合计 8 = 8 题各 +1。
  - 匿名/隐私：question 与 vote 阶段 `tally` 每次轮询恒为 `[]`；仅 reveal/ended 才出现 tally；视图顶层字段只有协议字段（无投票人→被投人映射、无额外私有字段）；`votedIds` 只含已投人 id（每轮 reveal 时 3 人）。
  - 错误：全程 `getState().errors = []`，脚本发出 8 个 `{type:"vote",targetId}` 均生效；无重试、无被拒。
- 未覆盖的边界（本局未实际发生，故无法判定）：8 题后并列加赛（绿独胜未触发）、全员弃权、非法投票（投自己/重复投/非 vote 阶段）等。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-most-likely.mjs`；明细 `.tmp/ai-playtest/agents/blue-most-likely-result.json`、`blue-most-likely-summary.txt`、`blue-most-likely.log`。

## 两真一假 20:26

- 结果：3 位主角全部轮完（蓝→橙→绿，`roundIndex` 1→2→3），最终三方并列 **2/2/2**，`outcome={"result":"draw","winnerIds":["p-dffee518","p-d6b92b38","p-b4a988ee"]}`。我（AI-蓝）是第 1 位主角；第 2 轮我投 `index 0` 恰好命中 `lieIndex 0` 却没得分，主角橙反而 +2；第 3 轮我投 `index 2`（`lieIndex 0`）。全程 `getState().errors=[]`。
- 发现：**[bug] two-truths 的投票 `index` 被 zod 校验剥掉，所有票都按「猜错」计分 → 猜对者永远 0 分，每个主角每轮固定 +2，3 人局必然 2/2/2 平局、outcome 必为三人共享 draw。**
  - 证据 1（live，第 2 轮主角 p-d6b92b38）：`lines=["我昨天在客厅里练了半小时钢琴。","我是 playGo 测试里负责橘色座位的 AI。","我每天的工作就是读代码和按规则玩游戏。"]`；我发 `{type:"vote",index:0}`（arena `dir=out` 的 game.action 原文：`{"type":"vote","index":0}`，v62），随后 `reveal={"lieIndex":0,"votes":[0,0,0],"subjectPoints":2,"correctIds":[]}`，scores 从 blue2/orange0/green0 变成 blue2/**orange2**/green0 —— 我猜对没有 +1，橙作为主角却 +2。
  - 证据 2（live，三轮 reveal 全部）：`votes=[0,0,0]`、`correctIds=[]`、`subjectPoints=2`；而 `votedIds` 显示每轮都有 2 名非主角投了票（r1 `[橙,绿]`、r2 `[蓝,绿]`、r3 `[橙,蓝]`）。r3 lieIndex=0，我发 `{"type":"vote","index":2}`（v66）；r1 我是主角未投、lieIndex=2 正常。最终 `scores=[blue2,orange2,green2]`，`outcome.result="draw"`，`winnerIds` 三人。按 spec 017「猜对 +1；主角每被一个人猜错 +1」，这些计分都不成立。
  - 根因（对照源码）：`server/hub.ts:155-159` 的 `gameActionSchema` 里 `vote` 变体只有 `targetId`/`chainId`，**没有 `index`**；zod 3.25.76 默认剥离未知键（实测 `z.object({type:z.literal("vote"),targetId:…,chainId:…}).safeParse({type:"vote",index:1})` → `{"type":"vote"}`）；`hub.ts:275-281` 把 `parsed.data.action` 传给游戏；`server/games/two-truths.ts:97-99` 读出 `undefined`，`vote !== null && (vote < 0 || vote > 2)` 对 undefined 全为 false → 放行，`votes.set(playerId, undefined)`；`revealNow`（two-truths.ts:165-170）里 `counts[undefined] += 1` 得 NaN（JSON 序列化后 `votes:[0,0,0]`），`index === lieIndex` 永远 false → 每个非弃权票都让主角 `subjectPoints++`。
  - 建议修复：zod 的 `vote` 变体补 `index: z.number().int().min(0).max(2).nullable().optional()`（或按游戏分开校验），`two-truths.ts` 对 `undefined` 也显式按非法拒绝；否则协议里规定的 `{type:"vote",index}` 永远不可能得分且不给任何 error。
  - 复现：脚本 `.tmp/ai-playtest/agents/blue-two-truths.mjs`；明细 `.tmp/ai-playtest/agents/blue-two-truths-result.json`、`.log`；arena 出站动作 `.tmp/ai-playtest/agents/blue-two-truths-arena-actions.json`（含 v62 `index:0`、v66 `index:2`）。
- 其他观察（未判为 bug）：write 阶段 `lines=null` 不泄露写作内容，全员提交后约 250ms 进 vote（`submittedIds` 3 人）；`roundIndex`/主角顺序与座位顺序一致；vote 首见余量 29953–29989ms、reveal 约 6.0s、write 89968ms；我的三句在第 1 轮打乱后正好仍是原顺序（lieIndex=2），随机下 1/6 可能，源码有 shuffle，无充分证据判为问题。
- [建议] `specs/017-two-truths.md:69` 的接口字段写 `votedCount`，而实际 `TwoTruthsView`（`shared/protocol.ts:555`）给的是 `votedIds: string[]`（UI 用 `votedIds.length` 换算）；同节「投票人身份不公开」与下发「谁已投」的 `votedIds` 字面有出入（未泄露投了哪句）。建议统一 spec 与实现措辞。

## 同一秒 20:31

- 结果：**全队胜利**。12/12 关一次通过（第 1 关 300ms → 第 12 关 55ms，阈值序列 300/260/220/190/160/135/115/100/85/75/65/55 逐关核对一致），`livesLeft=3` 全程未扣命，最终第 12 关 `deltaMs=8 ≤ 55`：`taps=[蓝7, 橙0, 绿8]`，`outcome={"result":"win","winnerIds":["p-dffee518","p-d6b92b38","p-b4a988ee"]}`。`errors=[]`，我的 12 次 tap 全部只发一次且全部命中 window（target=deadline-700，实际发出晚 0–0.95ms）。每关 deltaMs：4,2,3,4,9,4,3,2,6,3,8,8（均 ≤ 当关阈值）。
- 发现：[疑问·规范偏差，低危] **阶段时长与 spec/协议文档不一致**：spec 018 第 27–31 行 / PROTOCOL 14.3 说「ready 随机等待 1.5–4s → window 固定 2s」；实际实现是「ready 恒约 1.5s → window 时长随机 2–4.5s」。
  - 证据（live，12 次 window 全部）：首次观测 ready→首次观测 window 的间隔 `readyObservedMs` = 1492–1563ms（均值 1528ms，12/12 都≈1.5s，没有任何一次 >1.6s）；window 首见时 `deadline-now` = 2052–4357ms（≈2.0–4.5s，随机变化）。即窗口总在第 ~1.5s 后打开，只是关闭时间被随机拉长。
  - 根因（源码）：`server/games/sync-tap.ts:96-101` tick 的 ready 分支直接 `phase="window"; phaseEndsAt = now + extra + SYNC_TAP_WINDOW_MS`（extra=Math.random()*2500），而 countdown→ready 时 ready 的 `phaseEndsAt = now + SYNC_TAP_MIN_DELAY_MS`（=1500，固定）。随机量被加到了 window 的截止时间而不是 ready 的等待时间。
  - 影响：spec 说随机等待的作用是「防止数拍子」，但 window 打开时刻固定在 ready 后约 1.5s，可被预判；window 长度反而不固定为 2s。玩法/判定未坏（我的 3 人用 `deadline-700` 对齐仍稳定 2–9ms 极差）。若有意如此，请同步改 spec/PROTOCOL；否则应让 ready 的 deadline 随机到 1.5–4s、window 固定 2000ms。
- 其余核对通过：level 1→12 递增、失败重试逻辑本局未触发（0 失误）；`deltaMs` 与 `taps[].ms` 极差完全自洽（最小 ms=0）；成功时 `lastError=null` 且全员都有 tap；`phase` 走完 countdown→ready→window→result（或 ended）；window 首见余量 2052–4357ms（与实现 2–4.5s 一致）。
- 未覆盖边界：抢跑（early）、少按/超时（missing）、超阈值（spread）、重复 tap、掉线/重连、3 条命耗尽的失败结算。脚本严格只在 window 阶段 tap，故本局未产生 early。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-sync-tap.mjs`；明细 `.tmp/ai-playtest/agents/blue-sync-tap-result.json`、`.log`（含每次 attempt 的 deadline/target/发出时刻/deltaMs/taps）。

## 一起 UNO 20:33

- 结果：**AI-橙获胜**（`winnerId=p-d6b92b38`，ended v234，「AI-橙 打完手牌，获胜！」）。最终手牌数：AI-蓝 3、AI-橙 0、AI-绿 3；我（AI-蓝）没出完，未获胜。整局约 5.5 秒（20:33:05.8→20:33:11.3），`v151` 首状态（开局：AI-蓝 先手，三家各 7 张、`drawCount=86`、top=blue8）→ `v234` ended，连续 83 次 version 递增（arena log 无缺号，约 83 次动作）；我执行 **32 次动作**（20 次出牌 + 12 次摸牌），全程 `errors=[]`，脚本 51 个观测视图的一致性自检 0 失败。
- 发现：**未发现规则/视图问题**（按 spec 003 核对）。关键证据：
  - 出牌合法性：我每次出牌都来自当轮 `playableIds`（非 mustDraw 时与按 `currentColor`/`discardTop` 自行计算的期望集合逐次比对一致；51 个视图 0 次不一致），所有出牌都被接受并推进 version。
  - 效果：多例 `+2`（打 green:draw2 后下家手牌 +2 且被 skip，例如 v164 橙 5→7；v170 后 橙 5→7）、`+4`（v212 我打 wild4 选 blue → v214 绿 2→6，跳过下家后轮到蓝）、skip（v208→随后绿打 green:skip → 从绿 skipping 到蓝，v210 前绿 1→2 摸牌后轮到橙）、reverse（v172→v174 方向由 1→-1，绿再打 blue:reverse 方向回 1；v204 我打 drawn green:reverse → v206 dir=-1）。我至少 6 次动作拿到了下一个连续状态并对 手牌/颜色/方向/下家/手牌数改变 做了精确断言，全过；其余多次动作被下家衔接太快、轮询没抓到直接后继状态，只做了弱核对。
  - 摸牌/mustDraw：我 12 次摸牌中 4 次摸到可出的牌（v184 c30、v204 c67、v212 c106、v225 c43），这些状态 `mustDraw=true` 且 `playableIds` 恰好只含刚摸的那一张（长度 1）；我出掉后 `mustDraw` 恢复 false。另 8 次摸到不可出的牌自动轮到下家（手牌+1）。本局没有出现 mustDraw 且 playableIds 为空，所以 `pass` 分支未实际走到。
  - 隐私：`state.uno.players[]` 只有 id/name/avatar/handCount/connected（无 hand/card），`hand` 只有自己的牌且长度 == 自己的 handCount；非我回合时 `playableIds=[]`、`mustDraw=false`（我每次观测都断言）。无多余字段。
  - 视图自洽：所有视图 `currentColor===discardTop.color`（上家非 wild 时）、direction∈{1,-1}、lastEvent.id 单调、handCount 之和+drawCount≤107；ended 时 `winnerId`=橙且其 handCount=0、`playableIds=[]`、无额外 winner 提前出现。
- 未覆盖边界：2 人局 reverse 当 skip、牌堆用尽后的 reshuffle、pass、掉线；本局 3 人在线一路正常打完。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-uno.mjs`；明细 `.tmp/ai-playtest/agents/blue-uno-result.json`、`blue-uno-timeline.txt`、`blue-uno.log`、`blue-uno-arena-log.json`。

## 一愚惊人 20:38

- 结果：**橙队（AI-橙）胜**，`winnerTeam="B"`，比分 青队 A 2 : 橙队 B 3（targetScore=3，roundSeconds=20），共 6 回合（round=6，ended v262，lastEvent「橙队 先到 3 分，拿下这一局」）。
- 回合：1) rush·蓝描述·词「游泳池」→ 他人猜错（guesses 8 条全 ok:false），我在 msLeft≈3126ms 时 skip，0:0；2) talk·橙·「粽子」→ 我 chat「粽子」→橙 correct → B+1；3) act·绿·「猫头鹰」→我 chat 猜中 → A+1；4) lip·橙·「雨伞」→ 我猜「冰箱」错，橙 correct → B+1；5) rush·蓝·「七上八下」→ 绿 guess「七上八下」ok:true（winnerName=AI-绿）→ A+1；6) lip·橙·「迟到」→我猜「加班」错，橙 correct → B+1 到 3，ended。模式序列 rush,talk,act,lip,rush,lip（无连续重复）；队伍轮换 A,B,A,B,A,B；A 队描述者 蓝→绿→蓝；B 队始终橙（队内只有 1 人）——均符合 spec。
- 发现：**未发现服务端规则 bug**。核对：每回合 `turn.teamId` 与描述者所属队一致、回合后计分只在 correct 时给正确队伍 +1（其余 skip 不变），达到 3 分立即 ended 且 winnerTeam=B；word 私密——非描述者在 turn 阶段 `turn.word` 字段完全不存在（11 个去重视图里非描述者 turn 均 undefined），reveal/ended 才公开（我实际看到 游泳池/粽子/猫头鹰/雨伞/七上八下/迟到，均不重复且在词库）；rush 只收非描述者的 guess，round1 猜错不计分，round5 绿猜中后 winnerName=绿 并给 A +1；普通模式只通过描述者 correct 计分。`targetScore=3`、`roundSeconds=20` 生效；deadline 首见余量≈19955ms，reveal 持续约 1.9–2.3s+轮询；errors=[]。
- 备注：脚本 suspicious 里的 6 条「describer … not in team …」是**我脚本自己的断言写错**（把 string === boolean 当比较），紧随其后的 `turn.teamId === teamOf(describer)` 断言全部通过，不是游戏问题。另 round4/round6 橙 correct 时我们的 chat 快照里没看到队友的正确喊词（可能橙自行确认或绿的消息不在快照内），属玩家行为不是服务器 bug。未覆盖：correct 权限负测（非描述者发 correct 应被拒）、掉线/超时、pass。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-yiyu.mjs`；明细 `.tmp/ai-playtest/agents/blue-yiyu-result.json`、`blue-yiyu-analysis.txt`、`.log`。

## 你画我猜 20:42

- 结果：**AI-蓝（我）胜**，最终 scores：蓝 9（timeMs 30401）、橙 6（60316）、绿 5（62773），3 轮打完 ended（v278）。3 轮画手 蓝→橙→绿，词依次 蜡烛/灯泡/披萨。`targetScore` 无关；drawSettings roundsPerPlayer=1、roundSeconds=30、customWords 生效。
- [疑问·winnerId 未下发] `state.draw` 的 ended 视图**没有 winnerId**（`g.winnerId === undefined`，键都不存在）；而 `DrawGame` 类里有 winnerId 属性且有测试断言 `game.winnerId`，lead 的字段清单也列了 winnerId。`shared/protocol.ts:303-321` 的 `DrawView` 类型和 `docs/PROTOCOL.md:442-463` 的接口都没有 winnerId，`viewFor` 也没返回它；UI（DrawView.tsx:288,509）自行 `scores.sort(score,timeMs)` 算胜者。即：服务端算出了 winner 但没下发，客户端靠 scores 排序显示。若字段清单要求下发则是缺口，若以 protocol 为准则属正常——请确认。
- 核对通过（其余）：`state.draw.word` 仅画手在 draw 阶段有（非画手 draw 阶段均为 undefined，reveal 才公开）；我的 stroke（4 点 start=true）+追加（同 strokeId start=false 的 2 点，共 6 点）在后续 state.strokes 里同步出现（v270 4 点 → v271 6 点），无 errors。计分逐轮精确匹配：r1（蓝画·蜡烛）绿先猜对 5 分（+2773ms），橙未猜 → 超时 reveal，`allCorrect=false, drawerPoints=1`，蓝 +1/30000ms；r2（橙画·灯泡）我 68ms 猜对 5 分，绿未猜 → 超时，橙 +1，蓝 6/30068、橙 1/60000、绿 5/32773；r3（绿画·披萨）橙先猜对 5 分（+316ms）、我第二猜对 3 分（+333ms）→ **allCorrect=true、drawerPoints=0**，绿本轮涨的 +2 被退回、净增 0，未猜对/画手 timeMs 各 +30000 → 蓝 9/30401、橙 6/60316、绿 5/62773。5/3 分值顺序、allCorrect 退回、timeMs 规则（猜对者记用时，其余人与画手记整轮 30s）、guesses/correctGuessers 顺序均与 spec 一致；guesserCount=2。我猜错/猜对记录 ok 标记正确；重复猜对未发生。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-draw.mjs`；明细 `.tmp/ai-playtest/agents/blue-draw-result.json`、`.log`。

## 拍颜色 20:44

- 结果：**AI-绿（p-b4a988ee）胜**，`winnerId=p-b4a988ee`，3 轮总分 蓝 259.5 / 橙 269.6 / 绿 274.6（我第 3）。3 轮 target 樱花粉 #FFB7C5 → 珊瑚橙 #FF7F50 → 葡萄紫 #8B5CF6（不重复）；每轮 3 人都提交，全部在提交完立刻提前 reveal（首见 reveal 时距 shoot deadline 还余 36991/39924/39831ms），reveal 约 9.0–9.3s 后下一轮/ended（v296，winnerId 存在），errors=[]。
- 核对通过：每轮用服务端相同的 RGB→Lab→CIE76 ΔE 自己重算——distance（四舍五入 1 位）与 points=max(0, round(100−rawΔE,1)) 全部吻合，逐人逐轮：r1 樱花粉三家 rgb 都精确=target → 100/100/100；r2 珊瑚橙 绿 rgb(255,119,90) ΔE8.3→91.7、蓝(255,111,89) 11.8→88.2、橙(237,139,87) 13.3→86.7；r3 葡萄紫 橙(164,72,255) 17.1→82.9、绿(125,108,235) 17.1→82.9、蓝(105,116,228) 28.7→71.3。results 按 distance 升序；累计 score 逐轮=旧+points 全对（100→188.2→259.5 等）；winnerId=最高总分者；tie 无（本轮 top 唯一）；同名同距离 17.1 的橙/绿以 raw ΔE 17.087<17.134 排橙先绿后（显示舍入相同但内部 raw 排序，一致）。
- 隐私：[ok] 我的 reveal results 里**没有 photo 字段**、整个 color 视图 JSON 也不含 `data:image`；看不到别人的 photo/rgb 以外的提交内容（results.rgb 是公开设计）。我的 3 次 shoot 的 rgb 写入 results 与提交完全一致。
- 备注：脚本 suspicious 里唯一一条「submitted flag not reset at round 1 start」**不是 bug**——脚本启动晚于开局，首见 v286 时橙/绿已 submit=true（msLeft 37085），是我把「首见」当「轮开始」的断言误报；后续 r2/r3 首见时 submitted 均全部为 false。
- 未覆盖：未提交玩家本轮 0 分/不参与排名、photo 非法/超长拒绝、重复提交、超时 resolve、同分最高分 tie。photo 使用 lead 给的 1×1 PNG（114 字符，data:image/png;base64…）。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-color.mjs`；明细 `.tmp/ai-playtest/agents/blue-color-result.json`、`.log`。

## 协作开锁 20:46

- 结果：**全队 5/5 关通关胜利**（`outcome={"result":"win","winnerIds":["p-dffee518","p-d6b92b38","p-b4a988ee"]}`，ended v308 solvedCount=5 stageIndex=5，约 39s：12:46:08→12:46:48，deadline msLeft 679844，errors=[]）。各关：S1 线索拼齐 → 3351（我提交，success）；S2 → 7297（我提交）；S3 → 4845（**此前另一人先提交了错解 [4,0,4,5]，attemptsLeft 3→2**；我修好解析器后提交 4845 成功，进 S4 attemptsLeft 重置 3）；S4 → 4290（别人先提交）；S5 → 8689（别人提交，lastGuess=[8,6,8,9] lastGuessOk=true，直接 ended/win）。
- **[bug] 「每关结束公开该关答案」未实现**：spec 022 第 48 行明确「每关结束时公开该关答案（成功或失败都公开）」，但 `LockpickView`（shared/protocol.ts:646-660）没有 answer 字段、`server/games/lockpick.ts:138-153 viewFor()` 也不返回答案；`LockpickView.tsx` 无显示答案分支。猜对时 `action()`（lockpick.ts:164-174）在同一调用里 `startStage()`（202-215）立刻把 lastGuess/lastGuessOk 清空并生成新关 → 成功那关的答案只出现过在提交者自己的 digits 里；证据：S1 成功后首个视图 v303 = `phase playing, stageIndex 2, solvedCount 1, attemptsLeft 3, lastGuess null, lastGuessOk null, clues 已是新关的2条`，视图键集合无 answer；只有最后 S5 因 finish() 不 reset 才看得到 lastGuessOk=true。也即「答案公开」不可见，仅 `solvedCount/stageIndex` 推进可见。
- **[疑问·源码风险，本局未复现]** 同时提交：spec 第 47 行「两人几乎同时提交…先到的错误提交会消耗次数，后到的判为『已结算』」；但 `lockpick.ts:155-187 action()` 无关次 token，猜对后立刻 `startStage()` 生成新 code。若另一人几乎同时发出的相同正确答案后到，会被拿去和**新关** code 比较 → 判错并扣新关 attemptsLeft。本局每次成功后的新关 attemptsLeft 都是 3（未发生碰撞），所以未实测；建议 action 带 stageIndex 或按已结算忽略。
- 核对通过：`clues` 始终只有自己的 2 条（各关不同）；别人线索只来自 chat（我发出「关卡N线索：…」，从 chat 解析 6 条合并枚举，从未把别人线索混入自己的 clues）。0000–9999 枚举唯一解正确（S1 3351、S2 7297、S3 4845、S4 4290、S5 8689 均校验唯一）；错解 [4,0,4,5] 后 attemptsLeft 3→2、lastGuess/lastGuessOk=false；每次成功后 stageIndex+1、solvedCount+1、attemptsLeft 重置 3、lastGuess/lastGuessOk 清空、换新 2 条线索；总 deadline 全程不变（1798117087988）。未覆盖：用尽 3 次失败跳关、12min 超时 lose、非法 digits 拒绝、掉线。
- 说明（非游戏 bug）：我的解析器最初把「第 A 位比第 B 位大 d」的减法方向写反，导致 S3 一度 0 解；已修正并重启脚本，随即提交 4845 成功。重启后脚本把 S3 首见当「新关」产生的 3 条 suspicious（attemptsLeft=2 / lastGuess 未清空 / attemptsLeft -1）是**重启断言误报**，不是服务端问题。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-lockpick.mjs`；明细 `.tmp/ai-playtest/agents/blue-lockpick-result.json`、`.log`（含第一次运行追加内容）。

## 合作拆弹 20:49

- 结果：**持弹者是 AI-蓝（我）**；**拆弹成功、全队胜利**：`outcome={"result":"win","winnerIds":[蓝,橙,绿]}`，strikes=0，solvedCount=4，ended v323，lastEvent「拆弹成功」，用时约 0.7s（首见 msLeft 299946 → 结束时 299230，deadline 固定），errors=[]。
- 模块（我读自己的 detail 按手册算并操作，全部一次成功）：m1 wire `["red","red","black","black"]`（4线≥2红→最右红 index1）cut 1 → solved；m2 sequence buttons `["blue","white","yellow"]` light `red`（无同色→绿>黄>蓝>红>白 → 黄2、蓝0、白1）press 2,0,1 → solved；m3 code digits `[8,9,9,6]` → 目标 7225（8偶→7、9奇→2、9奇→2、6偶→5），dial 7,2,2,5（entered 依次 [7]→[7,2]→[7,2,2]→solved）→ solved；m4 wire `["yellow","white","yellow","yellow"]`（4线无红→第2根 index1）cut 1 → solved →「拆弹成功」。每步 action → 下一 version → 状态推进；solvedCount 0→1→2→3→4；lastEvent id 1..5 单调。
- 发现：**未发现服务端规则 bug**（本局是全部一次成功的 happy path）。holder 视图：未完成模块 detail 形状正确、完成后 detail 消失；strikes=0；deadline 全程不变。**我这一局是 holder，因此无法用自己的座位验证「crew 操作被忽略且不记失误」（不能操作别人座位；我没有发 crew 权限负测）**；crew 侧 detail 裁剪也只能由源码 `moduleView(): if (isHolder && !solved)` 确认，未实际看到 crew 视图。未覆盖：错剪/错按/错码的 strike+换实例、3 strikes 爆炸、超时 lose、掉线。
- 低优先观察：`DefuseGame.action` 的 `submit` 分支要求 `entered.length>=4`，但第 4 次 dial 已在同一调用里自动 `submitCode()`（错→清空 entered+strike，对→solved），所以该分支实际永远不可达（spec 接口列了 submit；UI DefuseView 也是 4 位输完自动循环发 dial，不发 submit）；另 spec 写的 `activeModuleId` 字段不在 DefuseView 里，spec 关联的 `src/components/DefuseManual.tsx` 不存在（手册内嵌在 `src/views/party/DefuseView.tsx` 的 Manual()）。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-defuse.mjs`；明细 `.tmp/ai-playtest/agents/blue-defuse-result.json`、`.log`。

## 键盘天空 20:51

- 结果：**AI-蓝胜**，`outcome={"result":"win","winnerIds":["p-dffee518"]}`，ended v342，最终累计 蓝 7 / 橙 4 / 绿 1。全程按 lead 指示：r1 提交 fixture + time=7.008333333333333（有效）；r2/r3 提交 fixture + time=0.1（invalid）。errors=[]。
- 逐轮：**r1** stage0「Pistachio pines」len36 → 3 人有效同时间 7.008333333333333 → 蓝 p1 s3、橙 p2 s2、绿 p3 s1，hasValid=true → **绿末位淘汰**（eliminated=true）；**r2** stage1「Cocoa crossing」len44 → 橙先 invalid（v336：橙 progress=1/invalid/place=1；我还没提交 progress=0/place=2）、我随后 invalid → result 蓝 p1 s5、橙 p2 s3、绿 p3 s1，hasValid=false → **无人淘汰**；**r3** stage2「Winding wafers」len48 → 两人都 invalid → 蓝 p1 s7、橙 p2 s4，hasValid=false → result 5s 后 ended → winnerIds=[蓝]（active 最高分 7）。
- 核对通过：round 1→2→3 / stage 0→1→2 正确；phase 时长（首见 now 差，含最多~70ms 轮询）：countdown→race 3180/3027/3028ms（应 3000），result→下一 countdown 5262/5045/5046ms（应 5000），race→result r1 1881ms（全员 finish 后立即 settle）、r2 77ms、r3 79ms；ended deadline=null；每轮 active 玩家 score delta == activeCount−place+1（r1 3/2/1、r2 2/1、r3 2/1），被淘汰者不再加分；you 与 players[] 对应一致；suspicious=0、errors=[]。invalid 提交后确实 `finished=true, invalid=true, time=null, progress=1`。
- [疑问·源码，本局未触发] spec 026 第 54 行「并列最高分时比较**总用时**」：`SkiesGame.finish()` 的 `totalTime` 实际用 `entry.time`，而 `nextRound()` 对 active 把 `time` 重置为 null——`entry.time` 只是**最后一轮**用时（invalid 时 null→Infinity），没有跨轮累计总用时字段。最终分数并列时该 tie-break 并非总用时。本局 7/4 无同分最高，未触发。
- [疑问·观测] spec 第 50 行「invalid 排最后」：`rankOrder` 的 group 是 valid完成(0) < invalid完成(1) < 未完成(2)，invalid 排在未完成者之前。live 观测 r2 v336：先 invalid 的橙 place=1（progress1）压过 progress0 未完成的蓝 place=2；之后两人都 invalid 才按稳定顺序（原 players 顺序）我1橙2。最终 result 没有未完成者，不影响本局名次。
- 未做：没有为 stage1/2 生成有效日志（按 lead 指示用 fixture invalid 覆盖 invalid 路径）；单轮 120s 超时、45s 部分进度排名、掉线 DNF、单人局未覆盖。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-skies.mjs`；明细 `.tmp/ai-playtest/agents/blue-skies-result.json`、`.log`。

## 谁是卧底 20:53

- 结果：我（AI-蓝）拿到的词 **漫画**，结算 reveal 身份 **civilian**，我活到最后。**卧底是陪练1（p-720f6c58，词「小说」），卧底胜**：`outcome={"result":"win","winnerIds":["p-720f6c58"]}`，ended v370 round=2。4 人：蓝/橙/绿 平民 漫画，陪练1 卧底 小说。
- 流程：word 8s（v349 msLeft 7933）→ r1 describe（橙→绿→陪练1→蓝，各 next 很快）→ vote 30s（我投绿）→ **runoff**（4 人各 1 票平票 → runoffIds=[4 人全员] 15s；我投绿）→ tally（eliminated=AI-绿 civilian 漫画）→ 6s 后直接 r2 describe（不再 word）→ 我→橙(→陪练1?)→vote(我投橙）→ tally（eliminated=AI-橙 civilian 漫画）→6s→ **ended**：alive 只剩 蓝(civilian)+陪练1(undercover) ≤2 且有卧底 → undercoverWin。speaker/描述阶段/投票推进正常，errors=[]，脚本 suspicious=0。
- **[bug] `tally` 字段永远是 []，票型（每人几票）从不展示**：UndercoverView 有 `tally`（lead 也列为要核对字段），但 `UndercoverGame.resolve()`（server/games/undercover.ts:195-247）算出 tally 后在每个分支都立即 `this.tally = []`（runoff 分支、endRoundWithoutElimination、淘汰后进 tally 都清空），`endRoundWithoutElimination`（249-258）同样清空。live 证据：我 14 个去重 view 里 `tally.length>0` 的 **0 个**；tally 阶段 v362/v369 也是 `tally=[]`；runoff v358/v361 也只有 runoffIds。`votedIds` 也在 resolve 被清空（tally/runoff 更看不出谁投了）。spec「所有人同时提交，统一揭晓」「计票 6 秒」+ 接口 tally 无法体现票型，只通过 eliminated/runoffIds 侧推。建议：resolve 后保留 tally 直到下一步 phase（或至少在 tally 阶段下发）。
- 隐私核对通过：describe/vote/runoff/tally 阶段存活玩家 `role/word` 都 undefined（只有出局者公开 role+word），`myWord` 只 mine；ended 才全员公开（陪练1 undercover 小说 是最后才看到）；无泄漏。乱序/同时票/平票→runoff 路径真实走到（4 人平票）；`平票→runoff→仍平票无人出局`、`连续2轮无人出局卧底胜`、`卧底全出局平民胜`、`全员弃权` 本局未触发。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-undercover.mjs`；明细 `.tmp/ai-playtest/agents/blue-undercover-result.json`、`.log`。

## 传画接龙 20:56

- 结果：4 步全走完（write→step0 draw→step1 guess→step2 draw→step3 guess→reveal×4→vote→ended v415）。我的词「太阳」；我的链 c0 内容：word 太阳 → draw 我(4点) → guess 橙「太阳」→ draw 绿(4点) → guess 陪练1「太阳」。最终 `voteTally=[{c0:2},{c1:2},{c2:0},{c3:0}]` → **c0 与 c1 并列最高各 2 票，应共同获胜（c0 owner=AI-蓝、c1 owner=AI-橙）**；但 **ended 视图 `outcome === undefined`（键都不存在）**，无法据此宣布胜者。
- **[bug] `RelayView.outcome` 永远不下发**：`RelayGame.finishVote()`（relay.ts:320-335）正确设置了 `this.outcome`，但 `viewFor()` 的各分支（relay.ts:60-119）返回对象都没带 `outcome`（base 里没有、write/step/reveal/vote/ended 分支都没补）。live：v415 ended 的 view 键为 gameId,phase,stepIndex,totalSteps,players,deadline,submittedIds,votedIds,revealIndex,chainCount,task,prompt,reveal,chains,voteTally —— 没有 outcome；我的脚本 3 条 suspicious 全是这个（ended without outcome / winnerIds undefined / result undefined）。按 tally 应得 winnerIds [p-dffee518,p-d6b92b38]、result=draw，实际 state.party.outcome undefined。
- **[bug] 纯标点猜词被接受**：spec 014 第 37 行明确「猜手提交 1–20 字文本；服务端去掉首尾空白后校验，纯标点视为无效」。`action({type:"guess"})`（relay.ts:152-161）只校验 `trim().length` 1–20，不查纯标点。live 证据：step3 的 guess 由 AI-绿（p-b4a988ee）提交，reveal c3 末节点 `guess:88ee="。。。", timeout:false`（见 `blue-relay-result.json` end.chains[c3].nodes[4]）——三个句号被正常接受为该环内容，而不是超时占位「（没猜出来）」。
- 核对通过：write 四人都提交 太阳/橙子/太阳/月亮（词只我的 prompt 可见：step0 我看到「太阳」；step1 prompt=draw(陪练1 f-f1-0 的线)、step2 prompt=word「小猫」、step3 prompt=draw；step 阶段无 `chains` 键，无整链泄漏；只收到自己那一手上一手）。reveal 4 条依次 2.5s（msLeft 2490/2439/2438/2492），链节点 kinds 都是 word,draw,guess,draw,guess、owner 轮转正确（step s 链 i 由 seat (i+s)%4 处理）；我的 prompt 与揭晓后对应节点逐一相等；我的 4 步提交都生效（submit/guess 后 submittedIds 含我 / 节点 text 与我的 guess 一致，stroke 4 点、4 点）。vote 一票投 c1(非自己链) 生效 → 4 人投票结束 → ended；votedIds 全 4。deadline 首见写 59924ms、draw 34967/34990、guess 19927/19928、reveal 2490→2492、vote 29977、ended；errors=[]。
- 未覆盖：超时占位（write/画/猜 timeout）、掉线替代、重连、弃权/无人投票、(word-1)轮数据等；我的 write 与 step 全部提前全员提交，没有走到超时路径（除了看到别人的纯标点被接受）。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-relay.mjs`；明细 `.tmp/ai-playtest/agents/blue-relay-result.json`、`.log`。

## 经典狼人杀 20:59

- 结果：**我是 1 号 AI-蓝，身份 wolf；与 5 号陪练2 同为狼，狼队胜**：`outcome={"result":"win","winnerIds":["p-dffee518","p-e6852895"]}`，ended v468，day=3。reveal：1 wolf、2 witch(AI-橙)、3 villager(AI-绿)、4 villager(陪练1)、5 wolf(陪练2)、6 seer(陪练3)；最后存活 1,5,6（狼+狼+预言家，平民 3/4 全灭 → 屠民狼胜）。全程 suspicious=0、errors=[]。
- 过程：D1 夜 wolf→我投刀 2 号（女巫首夜自救）→ 无人死亡；D1 speech 全员（无死者从 1 号起）→ vote 6 人投完 → runoffIds=[3,5,6]（三平）→ runoff 仍平 → 无人出局 → D2。D2 夜刀 3 号绿（death [3]）→ dawn 8s → lastWords 3号 → speech 从 4 号起（死者下一位）→ vote tally `[2号2票,4/5/6各1票,1号0票]` 唯一最高 2 号出局（witch）→ lastWords 2号 → D3 夜刀 4 号陪练1 → dawn 8s 后直接 ended（完成屠民）。我的出刀 2/3/4 号、D1/D2 vote 6号/2号、D1 runoff 3号；我每次发言后 next。
- 核对通过：夜间顺序只有 wolf→witch→seer（6 人无守卫，nightStep 其它阶段 null）；狼队友只在狼视角出现（`teammates=[{id,number,name:陪练2}]`）、非狼字段无 witch/seerResult；players[].role 在 ended 前始终 undefined、deaths 只含 id/number/name（无死因）；ended 才 reveal 全员 + outcome；day 1→2→3 递增；deadline：night 19991/20000、dawn 8000/7993、vote 30001、runoff 20000、speech 30001、lastWords 29992。
- [疑问·spec 未实现] spec 021 第 56 行「狼人手机能看到队友当前的选择，方便统一」：`WerewolfView.teammates` 只有 `{id,number,name}`（protocol.ts 类型同），viewFor 没有任何队友投票/选择的字段——live 夜 wolf 阶段我的 teammates 里看不到 5 号选了谁，只能各投（靠平票随机/多数）。属 spec 要求与实现/协议字段缺口。
- [疑问·与 undercover 同类] 平票→runoff 时 `resolveVote()`（werewolf.ts:573-584）先算 tally 后马上 `this.tally=[]; this.votes.clear()`；live D1 vote 全员投完后的 v441 直接 runoff 且 `tally=[]、votedIds=[]`，只能从 `runoffIds=[3,5,6]` 猜平票者，看不到原始票数分布（全 12 局里 tally 非空只在 D2 唯一出局后的 lastWords v463 出现）。spec「大屏显示…投票票型」/接口 tally 在平票路径看不到票型。
- 未覆盖：女巫毒药/自救以外用药、预言家验狼/验好人(6号 seer 的结果我没看)、猎人/守卫(6人局无)、狼队空刀、弃权/全员弃权、被毒死无遗言、掉线；本局女巫首夜被刀（首夜自救生效可见：D1 dawn 无人死亡）。
- 复现：脚本 `.tmp/ai-playtest/agents/blue-werewolf.mjs`；明细 `.tmp/ai-playtest/agents/blue-werewolf-result.json`、`.log`。
