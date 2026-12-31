# playGo 通信协议 v0.1（M0）

> 传输：WebSocket 文本帧，JSON，UTF-8。
> 地址：`ws://<host>:<port>/ws`（与页面同源，避免混合内容）。
> 服务端权威：客户端只发「意图」，状态由服务端计算后广播。
>
> 实现状态：M0 已落地，对应 `server/hub.ts` 与 `server/rooms.ts`。

---

## 1. 信封

所有消息共用一层信封，`type` 决定 `data` 的结构：

```jsonc
{
  "v": 1,
  "type": "room.join",
  "id": "c-8f3a", // 可选：客户端消息 ID，服务端用 ack 回应
  "ts": 1762345678901, // 客户端发送时间（毫秒），仅用于诊断
  "data": {}
}
```

- 未知 `type` 一律忽略，不报错（便于灰度）。
- 单帧上限 64 KB。超过即断开。
- 频率限制：每连接 30 条/秒，聊天 1 条/秒；超限回 `RATE_LIMITED`，连续 3 次断开。

---

## 2. 消息一览

| type             | 方向      | data                                                                          | 说明                                            |
| ---------------- | --------- | ----------------------------------------------------------------------------- | ----------------------------------------------- |
| `welcome`        | S→C       | `{clientId, protocol, serverTime}`                                            | 连接建立后立即下发                              |
| `room.create`    | C→S       | `{name, role, gameId?, avatar?}`                                              | 创建房间，可带上大厅里选好的游戏与本机头像      |
| `room.created`   | S→C       | `{room, token}`                                                               | 仅创建者收到；`token` 用于重连                  |
| `room.join`      | C→S       | `{code, name, role, token?, avatar?, seat?, ready?}`                          | 加入；带 `token` 即重连；入座页可带期望座位     |
| `room.state`     | S→C       | `{room, you, version, token, gameId, settings, game, uno, color, serverTime}` | 全量状态，任何变更后广播                        |
| `room.left`      | S→C       | `{playerId, reason}`                                                          | 玩家离开                                        |
| `player.ready`   | C→S       | `{ready}`                                                                     | 准备/取消                                       |
| `player.move`    | C→S       | `{x, z, facing?}`                                                             | 大厅像素房位置；仅 lobby，约 20 次/秒节流       |
| `player.moved`   | S→C       | `{playerId, x, z, facing}`                                                    | 位置广播；不改 version，不触发全量状态          |
| `player.update`  | C→S       | `{name?, avatar?}`                                                            | 修改用户资料，随后广播                          |
| `player.kick`    | C→S       | `{playerId}`                                                                  | 仅房主、仅大厅；移出玩家/大屏并使其 token 失效  |
| `room.hostplays` | C→S       | `{enabled}`                                                                   | 仅房主、仅大厅；切换房主是否参赛                |
| `chat.send`      | C→S       | `{text}`                                                                      | 文本 ≤ 200 字；大厅与对局中都可发               |
| `chat.message`   | S→C       | `{from, name, text, ts}`                                                      |                                                 |
| `game.select`    | C→S       | `{gameId}`                                                                    | 仅房主，仅大厅阶段                              |
| `game.settings`  | C→S       | `{settings}`                                                                  | 仅房主、仅大厅；目标分 3–20，回合 15–180 秒     |
| `game.start`     | C→S       | `{}`                                                                          | 仅房主；至少 2 名已准备的参赛者                 |
| `game.action`    | C→S       | `{action}`                                                                    | 见第 7 节                                       |
| `game.back`      | C→S       | `{}`                                                                          | 仅房主；结束本局回大厅                          |
| `skies.progress` | C→S       | `{round, seq, s, x, y, finished}`                                             | 键盘天空：约 10Hz 进度，仅比赛阶段，只做展示    |
| `skies.frame`    | S→C       | `{round, players:[{id,s,x,y,finished}]}`                                      | 键盘天空：10Hz 位置帧，不走全量 `room.state`    |
| `camera.join`    | C→S       | `{code}`                                                                      | 手机摄像头页加入信令；不加入房间、不占座位      |
| `camera.watch`   | C→S       | `{active}`                                                                    | 仅大屏/观战者：开始或停止观看本房间的手机摄像头 |
| `camera.signal`  | C→S / S→C | `{description:{type:"offer"\|"answer", sdp}}`                                 | WebRTC SDP；仅转发给同房间配对的一端            |
| `camera.peer`    | S→C       | `{connected}`                                                                 | 对端（摄像头或观看大屏）是否在线                |
| `ping` / `pong`  | C→S / S→C | `{t}` / `{t, serverTime}`                                                     | 心跳，5 秒一次                                  |
| `ack`            | S→C       | `{id}`                                                                        | 确认收到某条客户端消息                          |
| `error`          | S→C       | `{code, message, fatal}`                                                      | `fatal=true` 表示随后断开                       |

---

## 3. 数据结构

```ts
type Role = "screen" | "player" | "spectator"; // screen: 未参赛房主大屏；spectator: 独立观战大屏
type Phase = "lobby" | "playing" | "ended";

interface Player {
  id: string; // 服务端分配，稳定
  name: string; // 1–16 字
  avatar: Avatar; // { text, color }，默认取名字首字
  role: Role;
  seat: number; // 0 起，加入顺序
  ready: boolean;
  connected: boolean;
  joinedAt: number;
  latencyMs?: number; // 由心跳估算
  x?: number; // 大厅像素房里的位置；没走动过时为空
  z?: number;
  facing?: number; // 朝向弧度，归一化到 [-π, π]
}

interface Avatar {
  text: string; // 1–2 个字符或一个 emoji
  color: string; // #rrggbb
}

interface Room {
  code: string; // 4 位，去除易混字符
  hostId: string;
  phase: Phase;
  players: Player[];
  createdAt: number;
  maxPlayers: number; // 默认 8，只限制参赛者
  hostPlays: boolean; // 房主是否也参赛；false 时房主页面就是大屏
}

interface RoomState {
  room: Room;
  you: Player; // 当前连接对应的玩家
  version: number; // 单调递增，每次变更 +1
  token: string; // 本连接的重连凭证（每个玩家一份，只发给本人）
  gameId: string | null; // 房主选中的游戏
  settings: YiyuSettings; // 房主配置的规则
  game: YiyuView | null; // 当前游戏视图，按角色裁剪
  serverTime: number; // 用于客户端校准倒计时
}

interface YiyuSettings {
  targetScore: number; // 默认 8，允许 3–20
  roundSeconds: number; // 默认 60，允许 15–180
}
```

房间码字母表：`23456789ABCDEFGHJKLMNPQRSTUVWXYZ`（去掉了 `0 O 1 I`），4 位 ≈ 92 万种，局域网足够。

---

## 4. 连接与重连

```
连接 WS
  └─ 收 welcome {clientId}
       ├─ 新房：room.create / room.join
       └─ 重连：room.join {code, token}
            └─ 匹配 token → 复用 Player.id，connected=true
                 └─ 收 room.state（含当前 version）
```

- `token`：32 字节随机 hex，客户端存 `localStorage`，按房间码分键。
- 断线后服务端保留座位 **90 秒**（`connected=false`），超时移除并广播。
- 客户端重连策略：1s / 2s / 4s / 8s / 15s 上限，最多 10 次；成功后立刻 `ping` 校准延迟。
- `version` 跳跃（收到 > 本地 + 1）：说明丢帧，发 `state.resync` 取全量。M0 本来就是全量，可先用「每次覆盖」简化。

观战大屏用 `role: "spectator"` 加入同一房间：

- 不占 `maxPlayers` 名参赛者容量，不进入参赛名单，不需要 `ready`，不能执行游戏动作。
- 可以在 `lobby` / `playing` / `ended` 任意阶段加入；断线保留 90 秒，可凭 token 重连。
- 网页路由为 `/s/:code`；普通玩家加入仍是 `/j/:code`。

### 4.1 入座预览

`/j/:code` 先加载只读房态，不建立 WebSocket、不占房间成员：

```http
GET /api/rooms/:code
```

```ts
interface RoomSeatView {
  seat: number; // 下标即座位号
  role: Role;
  name: string;
  avatar: Avatar;
  connected: boolean;
}

interface RoomPreview {
  code: string;
  phase: Phase;
  maxPlayers: number;
  hostPlays: boolean;
  hostSeat: number; // -1 表示房主暂时不在桌上
  host: { name: string; avatar: Avatar };
  gameId: string | null;
  seats: (RoomSeatView | null)[]; // 长度 = maxPlayers，空位为 null
}
```

- 只返回昵称、头像、角色、在线状态；不返回玩家 id、token、准备状态、手牌、词语、照片。
- 玩家走到空椅后发 `room.join { code, name, role: "player", avatar, seat, ready: true }`。
- `seat` 是期望座位；服务端在空闲时采用，被占时从该座位顺时针找最近空位。
- `ready` 只对 `role: "player"` 生效，加入和准备原子完成；重连不改变原座位与准备状态。
- 观战大屏不占桌面座位；未参赛房主仍占一个参赛名额（`role: "screen"`），但画面里站在大屏旁；房主参赛后变成 `player` 坐椅子。
- 房间不存在返回 404；预览接口按 IP 限流，超过返回 429。房间发现关闭时仍可按房间码预览。

### 4.2 大厅位置

大厅像素房里的走动通过两条轻量消息同步，不进入游戏规则：

```jsonc
// C→S，仅 lobby、非 spectator；x/z 用房间坐标
{ "v": 1, "type": "player.move", "data": { "x": 1.25, "z": 2.5, "facing": 0.75 } }

// S→C，房间内广播；不改变 room.state 的 version
{ "v": 1, "type": "player.moved", "data": { "playerId": "p-xxxx", "x": 1.25, "z": 2.5, "facing": 0.75 } }
```

- 服务端把位置夹紧到约 `[-5.2, 5.2] × [-4.2, 4.2]`，每连接约 20 次/秒节流。
- `facing` 是朝向弧度；客户端发送前归一化，服务端也会归一化到 `[-π, π]`，不会因为绕圈累积而报错。
- 位置存在 `Player.x/z/facing` 上，重连时随 `room.state` 带回；客户端不需要重走一遍。
- 游戏开始后忽略 `player.move`；回到大厅后继续使用最后位置。
- 观战大屏不参与大厅位置同步；客户端用自己的座位/准备状态给默认站位。

---

## 5. 错误码

| code             | 含义                              | fatal    |
| ---------------- | --------------------------------- | -------- |
| `PROTOCOL_ERROR` | JSON/字段校验失败、帧超长；会断开 | ✅       |
| `ROOM_NOT_FOUND` | 房间码不存在或已结束              | ❌       |
| `ROOM_FULL`      | 人数已达上限                      | ❌       |
| `NAME_TAKEN`     | 昵称重复                          | ❌       |
| `BAD_TOKEN`      | 重连 token 无效                   | ❌       |
| `NOT_HOST`       | 非房主执行房主操作                | ❌       |
| `BAD_PHASE`      | 当前阶段不允许该操作              | ❌       |
| `RATE_LIMITED`   | 频率超限                          | ❌       |
| `KICKED`         | 被房主移出房间                    | 随后断开 |
| `INTERNAL`       | 服务端异常                        | ✅       |

---

## 6. 示例

创建房间：

```json
{ "v": 1, "type": "room.create", "id": "c-1", "data": { "name": "Alice", "role": "screen" } }
```

```json
{
  "v": 1,
  "type": "room.created",
  "data": {
    "token": "9f2c...",
    "room": { "code": "7K2M", "hostId": "p-1", "phase": "lobby", "players": [ /* ... */ ] }
  }
}
```

手机加入：

```json
{
  "v": 1,
  "type": "room.join",
  "id": "c-2",
  "data": { "code": "7K2M", "name": "小明", "role": "player" }
}
```

```json
{
  "v": 1,
  "type": "room.state",
  "data": {
    "version": 3,
    "you": { "id": "p-2", "name": "小明", "role": "player", "seat": 1, "ready": false, "connected": true },
    "room": { "code": "7K2M", "hostId": "p-1", "phase": "lobby", "players": [ /* 2 人 */ ] }
  }
}
```

---

## 7. 游戏：一愚惊人

### 7.1 视图

`room.state.data.game` 是按玩家裁剪过的 `YiyuView`：

```ts
interface YiyuView {
  gameId: "yiyu";
  phase: "turn" | "reveal" | "ended";
  round: number;
  targetScore: number; // 8
  roundSeconds: number; // 60
  teams: YiyuTeam[];
  turn: YiyuTurn | null;
  winnerTeam?: "A" | "B";
  lastEvent: YiyuEvent | null; // 客户端据此触发动画/音效/震动
}

interface YiyuTurn {
  teamId: "A" | "B";
  describerId: string;
  describerName: string;
  mode: "talk" | "act" | "lip" | "rush" | "draw";
  deadline: number; // 服务端 epoch ms
  word?: string; // 非绘画模式发给大屏和描述者；绘画模式只发给描述者；揭晓后所有人可见
  guesses: YiyuGuess[]; // 仅抢答模式
  strokes?: DrawStroke[]; // 仅绘画模式有，当前回合全量笔迹
  result?: "correct" | "skip" | "timeout";
  winnerName?: string;
}

interface YiyuEvent {
  id: number; // 单调递增，客户端去重
  kind: "turn" | "correct" | "skip" | "timeout" | "win";
  text: string;
}
```

裁剪规则：非绘画模式的 `word` 发给大屏（房主）和描述者；绘画模式只发给描述者，大屏与
其他玩家看 `strokes`。只要进入 `reveal` / `ended`，所有人可见答案。`strokes` 只发给所有大屏和
参赛者（含描述者），内容本来就是公开的。
房主不参赛，`teams` 里只包含手机玩家。
倒计时不靠推送，客户端用 `room.state.serverTime` 校准本地时钟后自行渲染。

### 7.2 动作

```jsonc
{ "v": 1, "type": "game.action", "data": { "action": { "type": "correct" } } }
{ "v": 1, "type": "game.action", "data": { "action": { "type": "skip" } } }
{ "v": 1, "type": "game.action", "data": { "action": { "type": "guess", "text": "泡面" } } }
{ "v": 1, "type": "game.action", "data": { "action": {
  "type": "stroke", "strokeId": "s1", "points": [{ "x": 0.2, "y": 0.4 }],
  "color": "#111827", "width": 10, "start": true
} } }
{ "v": 1, "type": "game.action", "data": { "action": { "type": "clear" } } }
```

- `correct` / `skip`：当前回合的描述者**或大屏（房主）**能发；其他玩家发送会被静默忽略。
  大屏可以代为计分，这样描述者不必一边比划一边看手机。
- `guess`：只在 `mode === "rush"` 且是参赛的手机玩家、且不是描述者时有效；答案归一化后全等才算对，首答命中者所在队伍 +1。大屏不能抢答。
- `stroke` / `clear`：只在 `mode === "draw"` 的 `turn` 阶段、且发送者是当前描述者时有效；坐标归一化到 0–1、
  单次最多 200 点、颜色 `#RRGGBB`、线宽 1–24、单回合总点数上限 6000，超出或非法提交被忽略。
  服务端用 `draw.delta` / `draw.clear` 广播笔迹增量；`YiyuTurn.strokes` 是全量快照，用于刷新 / 重连。

### 7.3 回合推进

服务端每 500 ms tick 一次：

1. `turn` 且超过 `deadline` → 记为 `timeout`，进入 `reveal`（约 2.3 秒）；
2. `reveal` 到时 → 切下一队、下一位描述者、随机模式与词，进入新的 `turn`；
3. 某队分数达到 `targetScore` → `ended`，广播 `winnerTeam`。

模式池为 `talk / act / lip / rush / draw`；每回合随机且不与上一回合相同。进入新回合时画板清空。
描述者掉线不会卡住回合：到点自动结算，下回合会跳过未连接的队员。

---

## 8. M0 不实现（预留）

- 二进制帧 / 增量补丁（`state.delta`）
- 房间列表与发现（本机多房间）
- 观战与角色切换
- 游戏层动作校验与回滚
- 鉴权（局域网内仅靠房间码 + token）

---

## 9. HTTP 接口（与 WebSocket 同源）

| 方法 | 路径               | 返回                                       | 说明                                     |
| ---- | ------------------ | ------------------------------------------ | ---------------------------------------- |
| GET  | `/api/health`      | `{ok, app, version, port, rooms, buildId}` | 健康检查；`buildId` 用于识别过期页面     |
| GET  | `/api/networks`    | `{port, urls: [{ip, iface, kind}]}`        | 生成二维码可用的局域网地址               |
| GET  | `/api/rooms`       | `{rooms: RoomSummary[]}`                   | 大厅房间列表                             |
| GET  | `/api/rooms/:code` | `RoomPreview`                              | 入座页只读房态；404 房间不存在，429 限流 |
| GET  | `/api/qr?text=`    | `image/svg+xml`                            | 生成二维码，只接受 http(s) 文本          |

`RoomSummary` 只含公开信息：房间码、房主名、游戏、人数、阶段，不含玩家 token。
`/api/rooms` 由客户端每 3 秒轮询一次，用来刷新大厅列表。
`/api/rooms/:code` 由 `/j/:code` 每 2 秒轮询一次；不改变房间状态，也不在大厅列表里额外暴露房间。

---

## 10. UNO

房间选中 `uno` 时，`room.state.game` 为 `null`，`room.state.uno` 是 `UnoView`：

```ts
interface UnoView {
  gameId: "uno";
  phase: "turn" | "ended";
  players: { id; name; avatar; handCount; connected }[];
  turnPlayerId: string;
  direction: 1 | -1;
  currentColor: "red" | "yellow" | "green" | "blue";
  discardTop: UnoCard;
  drawCount: number;
  hand: UnoCard[]; // 只有本人拿得到
  playableIds: string[]; // 只有本人且轮到自己时才有值
  mustDraw: boolean; // 摸牌后可选择出或不出
  winnerId?: string;
  lastEvent: { id; text } | null;
}

interface UnoCard {
  id: string;
  color: "red" | "yellow" | "green" | "blue" | "wild";
  kind: "number" | "skip" | "reverse" | "draw2" | "wild" | "wild4";
  value?: number;
}
```

动作（`game.action` 的 `action`）：

```jsonc
{ "type": "play", "cardId": "c12", "color": "red" }
{ "type": "draw" }
{ "type": "pass" }
```

- `play`：变色牌必须带 `color`；`mustDraw` 时只能出刚摸到的那张。
- `draw`：摸一张；摸到可出的牌会进入「可出 / 不出」选择，否则自动跳过。
- `pass`：只在 `mustDraw` 时有效。
- 大屏（房主）不参赛，拿到的 `hand` 永远为空。

---

## 11. 拍颜色

房间选中 `color` 时，`room.state.color` 是 `ColorView`：

```ts
interface ColorView {
  gameId: "color";
  phase: "shoot" | "reveal" | "ended";
  round: number; // 1..3
  totalRounds: number;
  target: { hex: string; name: string };
  deadline: number; // 本轮拍照截止
  players: { id; name; avatar; submitted; score; connected }[];
  results: {
    playerId;
    name;
    rgb: { r; g; b };
    distance: number; // Lab ΔE，越小越接近
    points: number;
    photo?: string; // 只发给大屏（房主）
  }[];
  winnerId?: string;
  lastEvent: { id; text } | null;
}
```

动作：

```jsonc
{
  "type": "shoot",
  "rgb": { "r": 62, "g": 180, "b": 137 },
  "photo": "data:image/jpeg;base64,..."
}
```

- 客户端用系统相机拍完，压到最长边 360px，取中心 44% 区域的平均色，一起发上来。
- 得分 = `max(0, 100 - ΔE)`，保留一位小数；排名只决定展示顺序，不按名次发固定分。
- `photo` 只接受 `data:image/` 且不超过 320 KB；照片只在大屏的揭晓视图里下发。
- 所有在线玩家都提交会提前揭晓，否则 40 秒到点揭晓；揭晓 9 秒后进入下一轮，3 轮结束。

---

## 12. 你画我猜

房间选中 `draw` 时，`room.state.draw` 是 `DrawView`：

```ts
interface DrawView {
  gameId: "draw";
  phase: "draw" | "reveal" | "ended";
  round: number;
  totalRounds: number; // = 在线参赛人数 × 每人轮数
  drawerId: string;
  drawerName: string;
  deadline: number;
  word?: string; // 作画时只给画手；揭晓后所有人可见
  scores: { id; name; avatar; score; timeMs; connected; isDrawer }[];
  strokes: DrawStroke[]; // 发给所有人，用于首次进入 / 重连重绘
  guesses: { name; text; ok; points? }[]; // 最近 8 条猜词，答对带本轮得分
  guesserCount: number; // 本轮需要猜对的总人数（画手以外）
  correctGuessers: { playerId; name; points }[]; // 本轮已猜对，按顺序
  result?: {
    word: string;
    guessers: { playerId; name; points }[];
    allCorrect: boolean;
    drawerPoints: number;
  };
  lastEvent: { id; text } | null;
}

interface DrawStroke {
  id: string;
  color: string; // #rrggbb
  width: number;
  points: { x: number; y: number }[]; // 归一化 0–1
}
```

动作（`game.action`）：

```jsonc
{ "type": "stroke", "strokeId": "s1", "points": [{ "x": 0.5, "y": 0.5 }],
  "color": "#111827", "width": 6, "start": true }
{ "type": "clear" }
{ "type": "guess", "text": "灯泡" }
```

- `stroke` / `clear` 仅当前画手有效；坐标、颜色、线宽、点数都会校验。
- 服务端把笔迹以 `draw.delta` / `draw.clear` 广播给房间内所有人，大屏和猜词手机都能实时看到。
- 首次进入或重连时通过 `room.state.draw.strokes` 全量重绘。
- 每次 `guess`（对错都算）都会广播新的 `room.state`，`draw.guesses` 里能看到所有人的猜测。
- 同一轮允许多人猜对，首个猜对不会结束本轮。按猜对顺序得分：第 1 位 5 分、第 2 位 3 分、第 3 位及以后 1 分；同一玩家重复猜对不重复得分。
- 本轮在所有猜词者都猜对或倒计时结束时进入揭晓（4.5 秒）。
- 画手本轮每有 1 名猜词者猜对 +1；如果所有猜词者都猜对，画手本轮 0 分。
- 猜对者累计用时记「本轮开始到答对」，未猜对者与画手记整轮时长；同分时按 `scores[].timeMs` 从小到大排名。
- 开局时只把在线玩家纳入本局，离线玩家不占轮次；房主可在结束后直接发 `game.start` 重开，无需重新准备。
- 大屏在作画阶段拿不到 `word`。

规则设置（`game.settings`，仅大厅阶段、仅房主）：

```jsonc
{
  "draw": {
    "roundsPerPlayer": 2,
    "roundSeconds": 80,
    "customWords": ["打工人", "早八", "摸鱼"]
  }
}
```

- `customWords` 追加到内置词库，不替换；单个词 1–20 字，最多 200 个，服务端会去重。
- `room.state.drawSettings` 会同步给所有人，下一局生效。

---

## 13. 房主参赛与观战大屏

### 13.1 切换房主模式

```jsonc
// C→S，仅房主、仅 lobby
{ "v": 1, "type": "room.hostplays", "data": { "enabled": true } }
```

- `enabled=true`：房主 `role` 变为 `player`，自动 `ready=true`，进入参赛名单；`room.hostPlays=true`。
- `enabled=false`：房主 `role` 变回 `screen`，`ready=false`，退出参赛名单；`room.hostPlays=false`。
- 房主始终是 `hostId`，开始、改规则、踢人、结束本局等控制仍在房主设备上。
- 独立大屏只是 `spectator`，没有任何房主控制。

### 13.2 参赛者与观战者

- 参赛者 = `role === "player"` 的玩家；房主参赛时包含房主。
- `game.start` 要求至少 2 名在线参赛者且都已 `ready`；大屏不需要准备，也不计数。
- 观战者 = `role === "spectator"`（独立大屏）或未参赛的房主 `role === "screen"`。
- 房间列表人数只统计参赛者；观战大屏不占容量。

### 13.3 观战视图裁剪

- 一愚惊人：非绘画模式的 `word` 发给大屏（`screen` / `spectator`）和当前描述者；绘画模式只发给当前描述者（大屏看画板）；参赛房主不是描述者时拿不到。
- 你画我猜：`word` 只发给当前画手，大屏与猜词者都拿不到。
- UNO：`hand` 只发给参赛者；大屏 `hand=[]`、`playableIds=[]`。
- 拍颜色：`results[].photo` 只发给大屏；参赛房主和其他玩家拿不到别人的照片。
- 客户端用 `you.role` 区分大屏布局（`screen` / `spectator`）和玩家布局（`player`）。

## 14. 聚会游戏（party 通道）

新一批游戏（014 / 015 / 016 / 017 / 018 / 019 / 022）不再给每个游戏加一个顶层字段，
统一放在 `room.state.party` 里，由 `gameId` 区分：

```ts
party: MostLikelyView |
  RelayView |
  UndercoverView |
  TwoTruthsView |
  SyncTapView |
  DefuseView |
  LockpickView |
  null;
```

- 每次全量广播仍然只带当前进行中的游戏；回大厅后 `party` 为 `null`。
- 视图都带 `phase`、`deadline`（服务端时间戳，配合 `serverTime` 校准）；私密字段按人裁剪。
- 合作局用 `outcome: { result: "win" | "lose" | "draw"; winnerIds: string[] }`，对抗局用 `winnerIds` 表示获胜玩家。

### 14.1 目录与人数

`GAME_CATALOG` 每条新增 `minPlayers` / `maxPlayers` / `difficulty` / `mode`，
开局时服务端用 `checkPlayerCount()` 校验，不满足直接返回 `BAD_PHASE`：

| gameId      | 人数 | 上手 | 模式   |
| ----------- | ---- | ---- | ------ |
| most-likely | 3–8  | easy | versus |
| relay       | 4–8  | easy | versus |
| undercover  | 4–8  | easy | versus |
| two-truths  | 3–8  | easy | mixed  |
| sync-tap    | 2–8  | easy | coop   |
| defuse      | 2–4  | hard | coop   |
| lockpick    | 2–4  | easy | coop   |

### 14.2 动作

`game.action` 新增以下类型（统一在 zod 里校验，具体语义由对应引擎判断）：

| type     | 字段                                            | 用在                     |
| -------- | ----------------------------------------------- | ------------------------ |
| `word`   | `text` 1–12 字                                  | relay 写词               |
| `guess`  | `text` 1–24 字                                  | 你画我猜 / relay 猜词    |
| `vote`   | `targetId?: string \| null`、`chainId?: string` | 015 / 016 投人，014 投链 |
| `next`   | 无                                              | 016 提前结束自己的描述   |
| `write`  | `lines: [string, string, string]`               | 017 写三句               |
| `tap`    | 无                                              | 018 按下                 |
| `cut`    | `wireIndex` 0–8                                 | 019 剪线                 |
| `press`  | `buttonIndex` 0–8                               | 019 顺序按键             |
| `dial`   | `value` 0–9                                     | 019 密码锁拨一位         |
| `submit` | 无                                              | 014 交卷 / 019 提交密码  |
| `digits` | `digits: number[4]`                             | 022 提交密码             |

### 14.3 各游戏阶段

- **015 谁最可能**：`question`（4s）→ `vote`（20s）→ `reveal`（7s），8 题；匿名投票、不能投自己、可弃权，得票最多 +1（并列都加），8 题后并列加赛最多 2 题。
- **014 传画接龙**：`write`（60s）→ `step`（画 35s / 猜 20s，步数 = min(人数, 5)）→ `reveal`（每条链 2.5s）→ `vote`（30s）。每人只拿到当前环节的上一手；投票不能投自己作为开头的链。
- **016 谁是卧底**：`word`（8s）→ `describe`（每人 20s，现场说话）→ `vote`（30s）→ 平票 `runoff`（15s）→ `tally`（6s）。发词不告诉身份；出局即公开身份与词；连续两轮无人出局判卧底胜。
- **017 两真一假**：`write`（90s）→ 按座位轮流 `vote`（30s）→ `reveal`（6s）。三句随机打乱，猜对 +1，主角每被猜错一人 +1；弃权两头都不算。
- **018 同一秒**：`countdown`（3s）→ `ready`（随机 1.5–4s）→ `window`（2s）→ `result`（3s）；12 关阈值 300→55ms，3 条命，抢跑/少按/差太多都扣命。
- **019 合作拆弹**：`playing` 5 分钟；4 个模块（剪线 / 顺序按键 / 密码锁），3 次失误；只有持弹者能操作，`detail` 只发给持弹者。
- **022 协作开锁**：`playing` 12 分钟；5 关，每人 2 条线索（只发本人），每关 3 次提交，用完作废进下一关。

## 15. 经典狼人杀

`gameId: "werewolf"`，6–12 人；房间上限已提到 12。

- 编号：开局按座位顺序分配 1–N，整局固定；视图里的 `players[].number` 就是这个编号。
- 角色：`wolf / seer / witch / hunter / guard / villager`；身份、狼人队友、女巫药量、守卫守人记录、预言家验人结果只发给本人（狼人之间共享队友）。
- 阶段：`night → dawn → hunter（可选）→ lastWords → speech → vote → runoff（可选）→ night …`，结束时 `ended`。
- 夜间步骤：`guard → wolf → witch → seer`，每步 20 秒；10 人以下没有守卫步骤。
- 动作：

| type        | 字段                                                | 说明                                             |
| ----------- | --------------------------------------------------- | ------------------------------------------------ |
| `guard`     | `targetId: string \| null`                          | 守卫守人；不能连续两晚守同一人                   |
| `wolf-kill` | `targetId: string \| null`                          | 狼人各自的刀，多票取多数，平票随机，全空刀为空刀 |
| `witch`     | `action: "save" \| "poison" \| "none"`、`targetId?` | 一晚最多一瓶药；首夜可自救                       |
| `seer`      | `targetId`                                          | 查验好人 / 狼人                                  |
| `hunter`    | `targetId: string \| null`                          | 猎人开枪；被毒死不能开枪                         |
| `vote`      | `targetId: string \| null`                          | 白天投票，可弃权，不能投自己                     |
| `next`      | 无                                                  | 提前结束自己的遗言 / 发言                        |

- 死亡：天亮只公布编号与昵称，不公布死因；被毒死者没有遗言；同守同救仍然死亡。
- 胜负：`outcome.winnerIds` 是获胜阵营的全部玩家（含已出局）；好人放逐所有狼，或狼人杀光所有神 / 所有民（屠边）。
- 结算时 `reveal` 公开所有人的身份。

---

## 16. 键盘天空竞速（skies）

> 规格：`specs/026-keyboard-skies.md`。2–8 人同关竞速，每轮末位淘汰，最多 3 轮。

### 16.1 为什么不是「服务端逐帧吃输入」

满速 9.8 单位/秒时，40ms 视觉延迟就会让关卡从 11/15 掉到 8/15，120ms 掉到 4/15，几乎全是掉下键面。
位置误差 ≈ 速度 × 延迟，所以：

- 手机本地跑**同一份确定性物理**（`shared/skies/`），操作零延迟；
- 冲线时把**整段输入日志**交给服务端，服务端用同一份代码重放，算出真实用时；
- 实时进度只用于展示，不参与判定（作弊只会让自己更难看）。

### 16.2 阶段与时间

| 阶段        | 含义             | 进入条件             |
| ----------- | ---------------- | -------------------- |
| `countdown` | 准备，3 秒       | 开局或上一轮结算后   |
| `race`      | 比赛，最长 45 秒 | 倒计时结束           |
| `result`    | 结算，5 秒       | 全员冲线或超时       |
| `ended`     | 结束             | 只剩 1 人或打满 3 轮 |

- 第 `r` 轮用第 `(r-1) % 15` 关；每轮所有参赛者同一关。
- 排名：正常完成按用时升序 → 重放校验失败 → 未完成按进度降序。
- 名次分 = `本轮参赛人数 - 名次 + 1`；每轮末位淘汰（全员无效时不淘汰）。

### 16.3 输入日志

`log` 是 base64，每 1/120 秒一个字节：

| 位  | 含义               |
| --- | ------------------ |
| 0   | 前进               |
| 1   | 后退               |
| 2   | 左                 |
| 3   | 右                 |
| 4   | 这一 tick 按下跳跃 |
| 5   | 减速（Shift）      |

- 最多 7200 字节（60 秒）；少于 8 字节或解码失败直接判无效。
- 掉下键面后的「回到起点」由物理内部自动完成，日志里不需要重置标记。

### 16.4 视图 `SkiesView`

```ts
interface SkiesView {
  gameId: "skies";
  phase: "countdown" | "race" | "result" | "ended";
  round: number; // 1 起
  totalRounds: number; // 3
  stage: number; // 0..14
  stageName: string;
  stageLength: number;
  startedAt: number | null; // 本轮开始的服务端时间
  deadline: number | null; // 当前阶段结束时间
  players: SkiesPlayerView[]; // 含已淘汰
  you: { id; progress; time; place; eliminated; score };
  outcome?: GameOutcome;
}
```

`SkiesPlayerView.progress` 是 0..1 的展示进度；`time` / `place` 只在结算后出现；
`invalid=true` 表示重放校验没通过，名次排在正常玩家之后。

### 16.5 错误与限流

- `skies.progress` 走全局 40 次/秒限流；10Hz 上报远低于上限，超频会被 `RATE_LIMITED` 拒绝。
- 非比赛阶段、轮次不匹配的进度直接丢弃，不回错误。
- `skies.finish` 走 `game.action`，重复提交只接受第一次。

---

## 17. 手机当摄像头（camera.*）

手机摄像头页不是房间成员：不占座、不计入人数、不进入 `room.state` 或 `/api/rooms/:code`。
大屏端通过现有的已入房 WS 发 `camera.watch`；手机端用一条独立 WS 发 `camera.join`。

```jsonc
// 手机端 → 服务端；房间必须存在
{ "v": 1, "type": "camera.join", "data": { "code": "7K2M" } }
// 大屏端 → 服务端；只有 screen / spectator 角色可观看
{ "v": 1, "type": "camera.watch", "data": { "active": true } }
// 任意一端 → 服务端 → 另一端：SDP offer 或 answer
{ "v": 1, "type": "camera.signal", "data": { "description": { "type": "offer", "sdp": "v=0..." } } }

// 服务端 → 任一端：对端是否存在
{ "v": 1, "type": "camera.peer", "data": { "connected": true } }
{ "v": 1, "type": "camera.signal", "data": { "description": { "type": "answer", "sdp": "v=0..." } } }
```

- 同一房间最多一个摄像头连接和一个观看连接；第二个会被 `BAD_PHASE` 拒绝并给出中文提示。
- `camera.watch` 只接受 `screen` / `spectator` 角色（大屏）；普通 `player` 的连接会被拒绝。
- `camera.signal` 只允许 `type` 为 `offer` / `answer`，`sdp` 长度 1–60,000；无对端时丢弃，不缓存旧 SDP。
- 摄像头连接断开、手机停止、大屏关闭弹窗、离开房间或掉线时，清理对应关系，并向另一端发送
  `camera.peer {connected:false}`。页面重连不会携带旧 SDP。
- 服务端只负责配对和转发信令，不接收、解码或存储视频帧；视频由 WebRTC P2P 传输。
