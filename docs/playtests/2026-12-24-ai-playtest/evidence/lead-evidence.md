# Lead 复核记录（2026-12-24，房间 9QVL，本地 8791）

## [已复现·严重] 两真一假：vote.index 被 hub 的 zod schema 剥掉，猜对永远不得分

- 第一次实际运行（20:26:30 左右，房间 two-truths，3 名 AI），round 1 主角 = AI-蓝（p-dffee518），
  三句 lines 打乱后 `lieIndex = 2`。AI-橙（p-d6b92b38）、AI-绿（p-b4a988ee）都投了 `{type:"vote", index:...}`
  （arena 的 `/api/log/orange` 与 `/api/log/green` 可查 outbound action 带 index），`votedIds` 两人都在。
  但 state 的 reveal = `{"lieIndex":2,"votes":[0,0,0],"subjectPoints":2,"correctIds":[]}`，scores = 蓝 2、橙 0、绿 0。
- 之后 round 2/3 同样：最终三轮后 `scores = 蓝2 橙2 绿2`，`outcome = {"result":"draw","winnerIds":[三人]}`。
  （每轮主角被猜错 2 人各 +1，因为所有投票都被当作「投错」；猜对的人从来没有 +1。）
- 根因：`server/hub.ts:156-160` 的 `gameActionSchema` 的 vote 分支只有 `targetId` / `chainId`，**没有 `index`**；
  zod 默认 strip 未知字段。两真一假引擎 `server/games/two-truths.ts:97` 收到 undefined 后：
  `vote !== null && (vote <0 || vote >2)` 因 undefined 比较为 false 而放行，`votes.set(playerId, undefined)`；
  `revealNow()` 里 `counts[undefined] += 1` 写到数组对象属性（NaN），`index === lieIndex` 永远 false，
  每张非弃权票都让 `subjectPoints += 1`。
- 对照：`specs/017-two-truths.md:68` 规定 `{ type: "vote"; index: number | null }`；38-40 行规定猜对 +1、
  主角按被猜错人数 +1。`shared/protocol.ts:564` 的 TwoTruthsAction 也写的是 index。
- 最小复现：`{type:"write", lines:[...3句5-40字]}` → 等 vote → 看 lines 的 lieIndex（只有 reveal 后才有，但可以
  在 reveal 看）→ 任意非主角发 `{type:"vote", index: <猜的假话下标>}`。看 reveal.votes 恒 [0,0,0]。
- 附加：`gameActionSchema` 里 write 分支只校验 1–40 字，引擎要求 5–40 字（trim 后）；不会崩，但两处校验不一致。
- 状态摘录：`{"phase":"reveal","roundIndex":1,"subjectId":"p-dffee518","reveal":{"lieIndex":2,"votes":[0,0,0],"subjectPoints":2,"correctIds":[]},"scores":[{"playerId":"p-dffee518","score":2},{"playerId":"p-d6b92b38","score":0},{"playerId":"p-b4a988ee","score":0}]}`

## [已复现·高] party 游戏断线重连后 party.players[].connected 不会恢复（另：leaveRoom 漏 setConnected(false)）

- 复现脚本：`.tmp/ai-playtest/repro-reconnect.mjs`（独立房间 JXPW，不干扰 AI 对局），输出 `logs/repro-reconnect.log`。
- 复现结果（most-likely，3 名玩家 甲/乙/丙）：
  - 丙关闭 WS 后 host 看到 `party.players[丙].connected=false`；
  - 丙带 token `room.join {code, token}` 重连成功后，`carol2.state.room.players[丙].connected=true`，但
    `carol2.state.party.players[丙].connected=false`，**host 视图也是 true/false 矛盾**（version 8）。
  - 随后甲、乙各投一票（丙没投），state 直接 `phase:"reveal"`，`votedIds` 只有甲、乙两人，
    `carolHadVoted:false` —— 本应等丙或等 20s vote deadline 的一轮被提前结束，丙被误弃权。version 10。
  - 附加：下一轮 vote 时甲发 `room.leave`；此后 host 的 `room.players` 已无甲，但 `party.players` 仍有甲且
    `connected:true`。`votes.size` 永远凑不齐 `connectedCount()`（算 3 但只 2 人可投）→ 只能等超时。
- 代码：`server/hub.ts` reconnect 分支（约 555-558 行）依次 `record.game/uno/color/draw?.setConnected(id, true)`，
  漏了 `record.party?.setConnected(id, true)`；`onClose`（约 952 行）有 `record.party?.setConnected(id, false)`。
  `leaveRoom`（约 566-579 行）也漏了 `record.party?.setConnected(id, false)`。
- 影响：所有 9 个 party 游戏重连后 connected 错；most-likely/两真一假等按 `connectedCount()` 提前推进投票的游戏
  会提前揭晓，重连玩家误失投票；leaveRoom 后 party 名单残留导致无法凑齐投票。
- 结果摘录：`{"reconnect":{"carolRoomConnected":true,"carolPartyConnected":false,"hostRoomConnected":true,"hostPartyConnected":false,"phase":"vote","votedIds":[],"version":8},"earlyReveal":{"phase":"reveal","votedIds":["p-ef7a2ca9","p-e00fa1f1"],"carolId":"p-7499795e","carolHadVoted":false,"version":10},"leaveRoom":{"aInRoomPlayers":false,"aInPartyPlayers":true,"aPartyConnected":true,"phase":"vote"}}`
