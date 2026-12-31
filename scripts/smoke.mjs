/**
 * M0 冒烟测试：直接对着已启动的服务跑一遍协议。
 *
 *   pnpm dev          # 另开一个终端
 *   node scripts/smoke.mjs
 *
 * 环境变量 BASE 可改地址，默认 http://localhost:8787
 */
import WebSocket from "ws";

const BASE = process.env.BASE ?? "http://localhost:8787";
const WS_URL = `${BASE.replace(/^http/, "ws")}/ws`;

let passed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

class Client {
  constructor(label) {
    this.label = label;
    this.messages = [];
    this.waiters = [];
  }

  async connect() {
    const ws = new WebSocket(WS_URL);
    this.ws = ws;
    ws.on("message", (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const waiter = this.waiters.find((w) => w.predicate(message));
      if (waiter) {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        waiter.resolve(message);
        return;
      }
      this.messages.push(message);
    });
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    return this.next((m) => m.type === "welcome");
  }

  next(predicate, timeout = 8000) {
    const index = this.messages.findIndex(predicate);
    if (index !== -1) {
      const [message] = this.messages.splice(index, 1);
      return Promise.resolve(message);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer);
        reject(new Error(`${this.label}: 等待消息超时`));
      }, timeout);
      this.waiters.push({ predicate, resolve, timer });
    });
  }

  send(type, data) {
    this.ws.send(JSON.stringify({ v: 1, type, data, ts: Date.now() }));
  }

  /** 清掉已经收到但还没消费的状态，避免切游戏时匹配到上一局的旧 room.state */
  flush() {
    this.messages = [];
  }

  close() {
    this.ws.close();
  }
}

async function main() {
  console.log(`\n对着 ${BASE} 跑 M0 冒烟测试\n`);

  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  check("健康检查", health.ok === true);

  const networks = await fetch(`${BASE}/api/networks`).then((r) => r.json());
  check("网卡枚举返回端口", typeof networks.port === "number");

  const qr = await fetch(
    `${BASE}/api/qr?text=${encodeURIComponent("http://192.168.1.2:8787/j/ABCD")}`,
  );
  const qrBody = await qr.text();
  check("二维码接口返回 SVG", qr.ok && qrBody.includes("<svg"));

  const host = new Client("房主");
  await host.connect();
  host.send("room.create", { name: "Alice", role: "screen", gameId: "yiyu" });
  const created = await host.next((m) => m.type === "room.created");
  const code = created.data.room.code;
  const hostToken = created.data.token;
  check("创建房间返回 4 位房间码", /^[23456789A-HJ-NP-Z]{4}$/.test(code), code);
  check("房主拿到 token", typeof hostToken === "string" && hostToken.length === 32);

  const createdState = await host.next((m) => m.type === "room.state" && m.data.room.code === code);
  check("建房时带上所选游戏", createdState.data.gameId === "yiyu");
  check(
    "默认房主只做大屏、不参赛",
    createdState.data.room.hostPlays === false &&
      createdState.data.you.role === "screen" &&
      createdState.data.you.ready === false,
  );

  const list1 = await fetch(`${BASE}/api/rooms`).then((r) => r.json());
  const listed = list1.rooms.find((room) => room.code === code);
  check("房间出现在大厅列表", listed?.phase === "lobby" && listed.players === 1);

  const previewResponse = await fetch(`${BASE}/api/rooms/${code}`);
  const preview = await previewResponse.json();
  check("入座预览可读", previewResponse.ok && preview.code === code);
  check(
    "预览座位数等于容量",
    Array.isArray(preview.seats) && preview.seats.length === preview.maxPlayers,
  );
  check(
    "房主大屏出现在预览",
    preview.hostSeat === 0 &&
      preview.seats[0]?.role === "screen" &&
      preview.seats[0]?.name === "Alice",
  );
  check(
    "预览不含玩家 id / token",
    !JSON.stringify(preview).includes('"id"') && !JSON.stringify(preview).includes("token"),
  );
  const missingPreview = await fetch(`${BASE}/api/rooms/ZZZZ`);
  check("不存在的房间预览返回 404", missingPreview.status === 404);

  const guest = new Client("玩家B");
  await guest.connect();
  guest.send("room.join", { code, name: "Bob", role: "player" });
  const guestState = await guest.next((m) => m.type === "room.state");
  check("玩家加入并拿到身份", guestState.data.you.name === "Bob");
  check("玩家角色为 player", guestState.data.you.role === "player");

  const hostSeesTwo = await host.next(
    (m) => m.type === "room.state" && m.data.room.players.length === 2,
  );
  check("房主看到新玩家", hostSeesTwo.data.room.players.length === 2);

  guest.send("chat.send", { text: "hello playGo" });
  const [hostChat, guestChat] = await Promise.all([
    host.next((m) => m.type === "chat.message"),
    guest.next((m) => m.type === "chat.message"),
  ]);
  check(
    "聊天广播到所有人",
    hostChat.data.text === "hello playGo" && guestChat.data.text === "hello playGo",
  );

  guest.close();
  const offline = await host.next(
    (m) => m.type === "room.state" && m.data.room.players.some((p) => !p.connected),
  );
  check(
    "断线标记为掉线",
    offline.data.room.players.some((p) => !p.connected),
  );

  const guest2 = new Client("玩家B-重连");
  await guest2.connect();
  guest2.send("room.join", { code, token: guestState.data.token });
  const resumed = await guest2.next((m) => m.type === "room.state");
  check("重连带回原身份", resumed.data.you.name === "Bob" && resumed.data.you.connected);
  check("重连不新增座位", resumed.data.room.players.length === 2);

  guest2.send("player.ready", { ready: true });
  const readyState = await host.next(
    (m) => m.type === "room.state" && m.data.room.players.some((p) => p.ready),
  );
  check(
    "准备状态同步",
    readyState.data.room.players.some((p) => p.ready),
  );

  const stranger = new Client("陌生人");
  await stranger.connect();
  stranger.send("room.join", { code: "ZZZZ", name: "Nobody", role: "player" });
  const notFound = await stranger.next((m) => m.type === "error");
  check("不存在的房间被拒绝", notFound.data.code === "ROOM_NOT_FOUND");

  stranger.send("room.join", { code, name: "Bob", role: "player" });
  const duplicate = await stranger.next((m) => m.type === "error");
  check("重名被拒绝", duplicate.data.code === "NAME_TAKEN");

  // ---- 游戏大厅 ----
  console.log("\n游戏大厅与一愚惊人");
  host.send("game.select", { gameId: "yiyu" });
  const selected = await host.next((m) => m.type === "room.state" && m.data.gameId === "yiyu");
  check("房主选择游戏后同步", selected.data.gameId === "yiyu");

  guest2.send("game.select", { gameId: "yiyu" });
  const notHost = await guest2.next((m) => m.type === "error" && m.data.code === "NOT_HOST");
  check("非房主不能选游戏", notHost.data.code === "NOT_HOST");

  host.send("game.settings", { settings: { targetScore: 5, roundSeconds: 45 } });
  const settingsState = await host.next(
    (m) => m.type === "room.state" && m.data.settings?.targetScore === 5,
  );
  check("房主修改规则并同步", settingsState.data.settings.roundSeconds === 45);

  guest2.send("game.settings", { settings: { targetScore: 9, roundSeconds: 30 } });
  const settingsDenied = await guest2.next((m) => m.type === "error" && m.data.code === "NOT_HOST");
  check("非房主不能改规则", settingsDenied.data.code === "NOT_HOST");

  // 只有 1 名手机玩家（房主不参赛）时不能开始
  host.send("game.start", {});
  const tooFew = await host.next((m) => m.type === "error" && m.data.code === "BAD_PHASE");
  check("只有 1 名手机玩家时不能开始", tooFew.data.message.includes("2 名"));

  const carol = new Client("玩家C");
  await carol.connect();
  carol.send("room.join", { code, name: "Carol", role: "player" });
  await carol.next((m) => m.type === "room.state" && m.data.you.name === "Carol");
  check("第三名玩家加入", true);

  carol.send("player.update", { avatar: { text: "🦊", color: "#38bdf8" } });
  const avatarState = await host.next(
    (m) =>
      m.type === "room.state" &&
      m.data.room.players.some((p) => p.name === "Carol" && p.avatar.text === "🦊"),
  );
  check(
    "头像更新并广播",
    avatarState.data.room.players.find((p) => p.name === "Carol").avatar.color === "#38bdf8",
  );

  carol.send("player.ready", { ready: true });
  await host.next(
    (m) =>
      m.type === "room.state" && m.data.room.players.some((p) => p.name === "Carol" && p.ready),
  );

  host.send("game.start", {});
  const hostStart = await host.next(
    (m) => m.type === "room.state" && m.data.game?.phase === "turn",
  );
  const bobStart = await guest2.next(
    (m) => m.type === "room.state" && m.data.game?.phase === "turn",
  );
  const carolStart = await carol.next(
    (m) => m.type === "room.state" && m.data.game?.phase === "turn",
  );
  check("游戏开始", hostStart.data.room.phase === "playing");
  const list2 = await fetch(`${BASE}/api/rooms`).then((r) => r.json());
  check(
    "开局后列表标记游戏中",
    list2.rooms.find((room) => room.code === code)?.phase === "playing",
  );
  check(
    "规则按房主配置生效",
    hostStart.data.game.roundSeconds === 45 && hostStart.data.game.targetScore === 5,
  );
  check(
    "房主是大屏、不参赛",
    hostStart.data.game.teams.every((team) =>
      team.members.every((member) => member.id !== hostStart.data.you.id),
    ),
  );
  check(
    "手机玩家分成两队",
    hostStart.data.game.teams.every((team) => team.members.length === 1),
  );
  check(
    "大屏能看到词或画板",
    hostStart.data.game.turn.mode === "draw"
      ? hostStart.data.game.turn.word === undefined &&
          Array.isArray(hostStart.data.game.turn.strokes)
      : typeof hostStart.data.game.turn.word === "string",
  );

  const playerStates = [
    { client: guest2, state: bobStart },
    { client: carol, state: carolStart },
  ];
  const describerId = hostStart.data.game.turn.describerId;
  const descEntry = playerStates.find((entry) => entry.state.data.you.id === describerId);
  const otherEntry = playerStates.find((entry) => entry !== descEntry);
  check("能找到描述者", descEntry !== undefined);
  check("描述者手机能看到词", typeof descEntry?.state.data.game.turn.word === "string");
  check("其他手机玩家看不到词", !otherEntry?.state.data.game.turn.word);

  otherEntry?.client.send("game.action", { action: { type: "correct" } });
  host.send("game.action", { action: { type: "correct" } });

  const reveal = await host.next(
    (m) => m.type === "room.state" && m.data.game?.turn?.result === "correct",
  );
  check(
    "大屏可以代为计分",
    reveal.data.game.teams.some((team) => team.score === 1),
  );
  check(
    "非描述者玩家计分被忽略",
    reveal.data.game.teams.reduce((sum, team) => sum + team.score, 0) === 1,
  );

  const nextRound = await host.next(
    (m) => m.type === "room.state" && m.data.game?.phase === "turn" && m.data.game.round === 2,
    6000,
  );
  check("揭晓后自动进入下一回合", nextRound.data.game.round === 2);

  const round2Describer = nextRound.data.game.turn.describerId;
  const round2Client = playerStates.find(
    (entry) => entry.state.data.you.id === round2Describer,
  )?.client;
  round2Client?.send("game.action", { action: { type: "correct" } });
  const reveal2 = await host.next(
    (m) =>
      m.type === "room.state" && m.data.game?.turn?.result === "correct" && m.data.game.round === 2,
  );
  check(
    "描述者自己也能计分",
    reveal2.data.game.teams.reduce((sum, team) => sum + team.score, 0) === 2,
  );

  // 模式每次随机；用跳过（不加分）把回合推进到「你画我猜」再走一遍绘画协议
  let round = 2;
  let drawState = null;
  for (let attempt = 0; attempt < 30 && !drawState; attempt++) {
    const nextTurn = await host.next(
      (m) => m.type === "room.state" && m.data.game?.phase === "turn" && m.data.game.round > round,
      8000,
    );
    round = nextTurn.data.game.round;
    if (nextTurn.data.game.turn.mode === "draw") {
      drawState = nextTurn;
      break;
    }
    host.send("game.action", { action: { type: "skip" } });
  }
  check("能随机到你画我猜模式", drawState !== null);

  if (drawState) {
    const drawTurn = drawState.data.game.turn;
    const drawDescriber = playerStates.find(
      (entry) => entry.state.data.you.id === drawTurn.describerId,
    );
    const drawOther = playerStates.find((entry) => entry !== drawDescriber);
    check("你画我猜模式大屏不显示词", drawTurn.word === undefined);
    check("你画我猜模式带全量笔迹快照", Array.isArray(drawTurn.strokes));

    const describerState = await drawDescriber.client.next(
      (m) =>
        m.type === "room.state" && m.data.game?.phase === "turn" && m.data.game.round === round,
    );
    const otherState = await drawOther.client.next(
      (m) =>
        m.type === "room.state" && m.data.game?.phase === "turn" && m.data.game.round === round,
    );
    check("你画我猜模式描述者手机能看到词", typeof describerState.data.game.turn.word === "string");
    check("你画我猜模式其他玩家看不到词", otherState.data.game.turn.word === undefined);

    drawDescriber.client.send("game.action", {
      action: {
        type: "stroke",
        strokeId: "smoke-s1",
        points: [
          { x: 0.2, y: 0.3 },
          { x: 0.25, y: 0.35 },
        ],
        color: "#111827",
        width: 10,
        start: true,
      },
    });
    const delta = await host.next((m) => m.type === "draw.delta" && m.data.strokeId === "smoke-s1");
    check("你画我猜笔迹实时广播给大屏", delta.data.points?.length === 2);

    drawDescriber.client.send("game.action", { action: { type: "clear" } });
    const cleared = await host.next((m) => m.type === "draw.clear");
    check("你画我猜清空广播给大屏", Boolean(cleared));

    drawDescriber.client.send("game.action", {
      action: {
        type: "stroke",
        strokeId: "smoke-s2",
        points: [{ x: 0.4, y: 0.5 }],
        color: "#111827",
        width: 10,
        start: true,
      },
    });
    await host.next((m) => m.type === "draw.delta" && m.data.strokeId === "smoke-s2");
    host.send("game.action", { action: { type: "skip" } });
    const drawReveal = await host.next(
      (m) =>
        m.type === "room.state" &&
        m.data.game?.phase === "reveal" &&
        m.data.game.round === round &&
        m.data.game.turn?.result === "skip",
    );
    check("你画我猜揭晓时保留全量笔迹", drawReveal.data.game.turn?.strokes?.length === 1);
  }

  host.send("game.back", {});
  const backToLobby = await host.next(
    (m) => m.type === "room.state" && m.data.room.phase === "lobby",
  );
  check("结束游戏回到大厅", backToLobby.data.game === null);

  // ---- UNO ----
  console.log("\nUNO");
  host.flush();
  guest2.flush();
  carol.flush();
  guest2.send("player.ready", { ready: true });
  carol.send("player.ready", { ready: true });
  await host.next(
    (m) => m.type === "room.state" && m.data.room.players.filter((p) => p.ready).length >= 2,
  );

  host.send("game.select", { gameId: "uno" });
  await host.next((m) => m.type === "room.state" && m.data.gameId === "uno");

  host.send("game.start", {});
  const unoHost = await host.next((m) => m.type === "room.state" && m.data.uno?.phase === "turn");
  check("UNO 开局", unoHost.data.uno.players.length === 2);
  check(
    "UNO 每人 7 张",
    unoHost.data.uno.players.every((p) => p.handCount === 7),
  );
  check("大屏没有手牌", unoHost.data.uno.hand.length === 0);

  const bobUno = await guest2.next((m) => m.data.uno?.phase === "turn");
  check("手机能看到自己的手牌", bobUno.data.uno.hand.length === 7);

  const unoTurnId = unoHost.data.uno.turnPlayerId;
  const unoClient = unoTurnId === bobUno.data.you.id ? guest2 : carol;
  unoClient.send("game.action", { action: { type: "draw" } });
  await host.next(
    (m) => m.type === "room.state" && m.data.uno?.players.some((p) => p.handCount === 8),
  );
  check("UNO 摸牌生效", true);

  // ---- 拍颜色 ----
  console.log("\n拍颜色");
  host.flush();
  guest2.flush();
  carol.flush();
  host.send("game.back", {});
  await host.next((m) => m.type === "room.state" && m.data.room.phase === "lobby");

  guest2.send("player.ready", { ready: true });
  carol.send("player.ready", { ready: true });
  await host.next(
    (m) => m.type === "room.state" && m.data.room.players.filter((p) => p.ready).length >= 2,
  );

  host.send("game.select", { gameId: "color" });
  await host.next((m) => m.type === "room.state" && m.data.gameId === "color");
  host.send("game.start", {});

  const colorHost = await host.next(
    (m) => m.type === "room.state" && m.data.color?.phase === "shoot",
  );
  check("拍颜色开局", colorHost.data.color.totalRounds === 3);
  check("大屏拿到目标色", /^#[0-9A-F]{6}$/i.test(colorHost.data.color.target.hex));

  const bobColor = await guest2.next((m) => m.data.color?.phase === "shoot");
  check(
    "手机能看到自己的状态",
    bobColor.data.color.players.some((p) => p.id === bobColor.data.you.id),
  );

  guest2.send("game.action", {
    action: {
      type: "shoot",
      rgb: { r: 200, g: 120, b: 90 },
      photo: `data:image/jpeg;base64,${"A".repeat(64)}`,
    },
  });
  const shot = await host.next(
    (m) => m.type === "room.state" && m.data.color?.players.some((p) => p.submitted),
  );
  check(
    "提交照片后标记已拍",
    shot.data.color.players.some((p) => p.submitted),
  );

  // ---- 你画我猜 ----
  console.log("\n你画我猜");
  host.flush();
  guest2.flush();
  carol.flush();
  host.send("game.back", {});
  await host.next((m) => m.type === "room.state" && m.data.room.phase === "lobby");

  guest2.send("player.ready", { ready: true });
  carol.send("player.ready", { ready: true });
  await host.next(
    (m) => m.type === "room.state" && m.data.room.players.filter((p) => p.ready).length >= 2,
  );

  host.send("game.select", { gameId: "draw" });
  await host.next((m) => m.type === "room.state" && m.data.gameId === "draw");
  host.send("game.settings", {
    draw: {
      roundsPerPlayer: 2,
      roundSeconds: 60,
      customWords: ["自定义甲", "自定义乙"],
    },
  });
  const drawSettingsState = await host.next(
    (m) => m.type === "room.state" && m.data.drawSettings?.roundsPerPlayer === 2,
  );
  check(
    "你画我猜规则可设置",
    drawSettingsState?.data.drawSettings.roundSeconds === 60 &&
      drawSettingsState?.data.drawSettings.customWords.length === 2,
  );
  host.send("game.start", {});

  const drawHost = await host.next((m) => m.type === "room.state" && m.data.draw?.phase === "draw");
  check("你画我猜开局", drawHost.data.draw.totalRounds === 4);
  check("大屏在画图阶段看不到词", drawHost.data.draw.word === undefined);

  const bobDraw = await guest2.next((m) => m.data.draw?.phase === "draw");
  const carolDraw = await carol.next((m) => m.data.draw?.phase === "draw");
  const entries = [
    { client: guest2, view: bobDraw.data },
    { client: carol, view: carolDraw.data },
  ];
  const drawerEntry = entries.find((entry) => entry.view.draw.drawerId === entry.view.you.id);
  const drawOther = entries.find((entry) => entry !== drawerEntry);
  check("画手能看到词", typeof drawerEntry?.view.draw.word === "string");

  guest2.send("chat.send", { text: "对局里也能聊" });
  const drawChat = await host.next(
    (m) => m.type === "chat.message" && m.data.text === "对局里也能聊",
  );
  check("对局中聊天广播", drawChat.data.text === "对局里也能聊");

  drawerEntry?.client.send("game.action", {
    action: {
      type: "stroke",
      strokeId: "s1",
      points: [{ x: 0.5, y: 0.5 }],
      color: "#111827",
      width: 6,
      start: true,
    },
  });
  const delta = await host.next((m) => m.type === "draw.delta");
  check("笔迹实时转发给大屏", delta.data.points.length === 1);

  const drawWord = drawerEntry?.view.draw.word ?? "";
  drawOther?.client.send("game.action", { action: { type: "guess", text: "完全不搭" } });
  const drawWrong = await host.next(
    (m) => m.type === "room.state" && (m.data.draw?.guesses?.length ?? 0) > 0,
  );
  check("猜错也会同步给所有人", drawWrong.data.draw.guesses[0]?.ok === false);

  drawOther?.client.send("game.action", { action: { type: "guess", text: drawWord } });
  const drawReveal = await host.next(
    (m) => m.type === "room.state" && m.data.draw?.phase === "reveal",
  );
  check("猜对后揭晓答案", drawReveal.data.draw.result?.word === drawWord);
  check(
    "首位猜对按 5 分",
    drawReveal.data.draw.result?.guessers?.[0]?.points === 5 ||
      drawReveal.data.draw.scores.some((player) => player.score === 5),
  );
  check(
    "全员猜对画手 0 分",
    drawReveal.data.draw.result?.allCorrect === true &&
      drawReveal.data.draw.result?.drawerPoints === 0 &&
      drawReveal.data.draw.scores
        .filter((player) => player.isDrawer)
        .every((player) => player.score === 0),
  );

  host.send("player.kick", { playerId: bobDraw.data.you.id });
  const drawKickDenied = await host.next((m) => m.type === "error");
  check("游戏进行中不能踢人", drawKickDenied.data.code === "BAD_PHASE");

  // ---- 房主踢人 ----
  console.log("\n房间管理");
  const kickHost = new Client("踢人房主");
  await kickHost.connect();
  kickHost.send("room.create", { name: "KickHost", role: "screen" });
  const kickCreated = await kickHost.next((m) => m.type === "room.created");
  const kickCode = kickCreated.data.room.code;

  const kickA = new Client("未准备玩家");
  await kickA.connect();
  kickA.send("room.join", { code: kickCode, name: "KickA", role: "player" });
  const kickAState = await kickA.next(
    (m) => m.type === "room.state" && m.data.you.name === "KickA",
  );

  const kickB = new Client("准备玩家");
  await kickB.connect();
  kickB.send("room.join", { code: kickCode, name: "KickB", role: "player" });
  await kickB.next((m) => m.type === "room.state" && m.data.you.name === "KickB");
  kickB.send("player.ready", { ready: true });
  await kickHost.next(
    (m) =>
      m.type === "room.state" && m.data.room.players.some((p) => p.name === "KickB" && p.ready),
  );

  kickB.send("player.kick", { playerId: kickAState.data.you.id });
  const notHostKick = await kickB.next((m) => m.type === "error");
  check("非房主不能踢人", notHostKick.data.code === "NOT_HOST");

  kickHost.send("player.kick", { playerId: kickAState.data.you.id });
  const kicked = await kickA.next((m) => m.type === "error");
  check("被踢玩家收到 KICKED", kicked.data.code === "KICKED");
  const afterKick = await kickHost.next(
    (m) =>
      m.type === "room.state" &&
      m.data.room.players.length === 2 &&
      m.data.room.players.some((p) => p.name === "KickB"),
  );
  check(
    "踢人后玩家列表更新",
    afterKick.data.room.players.every((p) => p.name !== "KickA"),
  );

  const kickRejoin = new Client("被踢重连");
  await kickRejoin.connect();
  kickRejoin.send("room.join", {
    code: kickCode,
    name: "KickA",
    role: "player",
    token: kickAState.data.token,
  });
  const rejoinDenied = await kickRejoin.next((m) => m.type === "error");
  check("被踢后旧 token 失效", rejoinDenied.data.code === "BAD_TOKEN");

  kickHost.close();
  kickB.close();
  kickA.close();
  kickRejoin.close();

  // ---- 房主参赛与独立大屏 ----
  console.log("\n房主参赛与大屏");
  const hpHost = new Client("参赛房主");
  await hpHost.connect();
  hpHost.send("room.create", { name: "PlayHost", role: "screen", gameId: "draw" });
  const hpCreated = await hpHost.next((m) => m.type === "room.created");
  const hpCode = hpCreated.data.room.code;

  hpHost.send("room.hostplays", { enabled: true });
  const hpState = await hpHost.next(
    (m) => m.type === "room.state" && m.data.room.hostPlays === true,
  );
  check(
    "房主参赛后自动准备",
    hpState.data.you.role === "player" && hpState.data.you.ready === true,
  );

  const hpPlayer = new Client("陪玩玩家");
  await hpPlayer.connect();
  hpPlayer.send("room.join", { code: hpCode, name: "PlayMate", role: "player" });
  await hpPlayer.next((m) => m.type === "room.state" && m.data.you.name === "PlayMate");
  hpPlayer.send("player.ready", { ready: true });
  await hpHost.next(
    (m) =>
      m.type === "room.state" && m.data.room.players.some((p) => p.name === "PlayMate" && p.ready),
  );

  const hpScreenKick = new Client("待踢大屏");
  await hpScreenKick.connect();
  hpScreenKick.send("room.join", { code: hpCode, name: "大屏", role: "spectator" });
  const hpScreenKickState = await hpScreenKick.next(
    (m) => m.type === "room.state" && m.data.you.role === "spectator",
  );
  check("观战大屏可以加入", hpScreenKickState.data.you.role === "spectator");
  check(
    "观战大屏不占参赛名额",
    hpScreenKickState.data.room.players.filter((p) => p.role === "player").length === 2,
  );
  hpHost.send("player.kick", { playerId: hpScreenKickState.data.you.id });
  const hpKicked = await hpScreenKick.next((m) => m.type === "error");
  check("房主可以移出大屏", hpKicked.data.code === "KICKED");

  hpPlayer.send("room.hostplays", { enabled: false });
  const hpDenied = await hpPlayer.next((m) => m.type === "error");
  check("非房主不能切换房主参赛", hpDenied.data.code === "NOT_HOST");

  const hpScreen = new Client("大屏");
  await hpScreen.connect();
  hpScreen.send("room.join", { code: hpCode, name: "大屏", role: "spectator" });
  const hpScreenState = await hpScreen.next(
    (m) => m.type === "room.state" && m.data.you.role === "spectator",
  );
  check("参赛房主 + 1 名玩家满足开局条件", hpScreenState.data.room.hostPlays === true);

  hpHost.send("game.start", {});
  const hpHostGame = await hpHost.next(
    (m) => m.type === "room.state" && m.data.draw?.phase === "draw",
  );
  const hpScreenGame = await hpScreen.next(
    (m) => m.type === "room.state" && m.data.draw?.phase === "draw",
  );
  check(
    "房主以玩家身份开局",
    hpHostGame.data.you.role === "player" &&
      hpHostGame.data.draw.scores.some((player) => player.id === hpHostGame.data.you.id),
  );
  check("大屏拿不到你画我猜的词", hpScreenGame.data.draw.word === undefined);
  check(
    "大屏不进入比分",
    hpScreenGame.data.draw.scores.every((player) => player.id !== hpScreenState.data.you.id),
  );

  const hpList = await fetch(`${BASE}/api/rooms`).then((r) => r.json());
  const hpSummary = hpList.rooms.find((room) => room.code === hpCode);
  check("大屏不计入房间人数", hpSummary?.players === 2);

  const hpScreenLate = new Client("迟到大屏");
  await hpScreenLate.connect();
  hpScreenLate.send("room.join", { code: hpCode, name: "大屏", role: "spectator" });
  const hpLateState = await hpScreenLate.next(
    (m) => m.type === "room.state" && m.data.you.role === "spectator" && m.data.draw,
  );
  check("大屏可以在游戏中加入", Boolean(hpLateState.data.draw));

  if (hpHostGame.data.draw.drawerId === hpHostGame.data.you.id) {
    hpHost.send("game.action", {
      action: {
        type: "stroke",
        strokeId: "host-s1",
        points: [{ x: 0.5, y: 0.5 }],
        color: "#111827",
        width: 6,
        start: true,
      },
    });
    const hpDelta = await hpScreen.next((m) => m.type === "draw.delta");
    check("参赛房主可以画画", hpDelta.data.points.length === 1);
  } else {
    check("参赛房主进入猜词者名单", hpHostGame.data.draw.scores.length === 2);
  }

  hpHost.close();
  hpPlayer.close();
  hpScreen.close();
  hpScreenLate.close();
  hpScreenKick.close();

  console.log("\n入座座位");
  const seatHost = new Client("座位房主");
  await seatHost.connect();
  seatHost.send("room.create", { name: "SeatHost", role: "screen" });
  const seatCreated = await seatHost.next((m) => m.type === "room.created");
  const seatCode = seatCreated.data.room.code;
  const seatPreview = await fetch(`${BASE}/api/rooms/${seatCode}`).then((r) => r.json());
  check(
    "预览显示房主大屏位",
    seatPreview.hostSeat === 0 && seatPreview.seats[0]?.role === "screen",
  );

  const sitterA = new Client("座位A");
  await sitterA.connect();
  sitterA.send("room.join", {
    code: seatCode,
    name: "SeatA",
    role: "player",
    seat: 3,
    ready: true,
  });
  const sitterAState = await sitterA.next((m) => m.type === "room.state");
  check("指定座位生效", sitterAState.data.you.seat === 3);
  check("坐下即准备", sitterAState.data.you.ready === true);

  const sitterB = new Client("座位B");
  await sitterB.connect();
  sitterB.send("room.join", {
    code: seatCode,
    name: "SeatB",
    role: "player",
    seat: 3,
    ready: true,
  });
  const sitterBState = await sitterB.next((m) => m.type === "room.state");
  check(
    "抢同一把椅子时改派座位",
    sitterBState.data.you.seat !== 3 && sitterBState.data.you.ready === true,
  );

  const seatPreview2 = await fetch(`${BASE}/api/rooms/${seatCode}`).then((r) => r.json());
  check(
    "预览反映新座位",
    seatPreview2.seats[3]?.name === "SeatA" &&
      seatPreview2.seats[sitterBState.data.you.seat]?.name === "SeatB",
  );

  const sitterScreen = new Client("入座观战");
  await sitterScreen.connect();
  sitterScreen.send("room.join", {
    code: seatCode,
    name: "SeatScreen",
    role: "spectator",
    seat: 1,
  });
  const sitterScreenState = await sitterScreen.next(
    (m) => m.type === "room.state" && m.data.you.role === "spectator",
  );
  check("观战大屏不占桌面座位", sitterScreenState.data.you.seat >= seatPreview2.maxPlayers);

  const sitterReconnect = new Client("座位A重连");
  await sitterReconnect.connect();
  sitterReconnect.send("room.join", { code: seatCode, token: sitterAState.data.token });
  const seatResumed = await sitterReconnect.next(
    (m) => m.type === "room.state" && m.data.you.name === "SeatA",
  );
  check(
    "重连保持座位与准备",
    seatResumed.data.you.seat === 3 && seatResumed.data.you.ready === true,
  );

  console.log("\n大厅移动");
  sitterReconnect.send("player.move", { x: 1.25, z: 2.5, facing: 0.75 });
  const moved = await seatHost.next(
    (m) => m.type === "player.moved" && m.data.playerId === sitterAState.data.you.id,
  );
  check(
    "大厅移动广播",
    moved.data.x === 1.25 && moved.data.z === 2.5 && moved.data.facing === 0.75,
  );
  await new Promise((resolve) => setTimeout(resolve, 70));
  sitterReconnect.send("player.move", { x: 0.5, z: 0.5, facing: 9.9 });
  const normalizedMove = await seatHost.next(
    (m) =>
      m.type === "player.moved" && m.data.playerId === sitterAState.data.you.id && m.data.x === 0.5,
  );
  check("大厅移动朝向归一化", Math.abs(normalizedMove.data.facing + 2.67) < 0.02);
  await new Promise((resolve) => setTimeout(resolve, 70));
  sitterReconnect.send("player.move", { x: 5.9, z: -5.9, facing: 0 });
  const clampedMove = await seatHost.next(
    (m) => m.type === "player.moved" && m.data.playerId === sitterAState.data.you.id,
  );
  check("大厅移动边界夹紧", clampedMove.data.x === 5.2 && clampedMove.data.z === -4.2);
  sitterReconnect.send("player.update", { avatar: { text: "A", color: "#3ee08f" } });
  const movedState = await seatHost.next(
    (m) =>
      m.type === "room.state" &&
      m.data.room.players.some(
        (player) => player.id === sitterAState.data.you.id && player.x === 5.2,
      ),
  );
  check("大厅位置进入全量状态", Boolean(movedState));

  const moveResume = new Client("移动重连");
  await moveResume.connect();
  moveResume.send("room.join", { code: seatCode, token: sitterAState.data.token });
  const moveResumed = await moveResume.next(
    (m) => m.type === "room.state" && m.data.you.name === "SeatA",
  );
  check("重连保留大厅位置", moveResumed.data.you.x === 5.2 && moveResumed.data.you.z === -4.2);
  moveResume.close();

  // ---- 聚会游戏（party 通道）----
  console.log("\n聚会游戏通道");
  const partyHost = new Client("聚会房主");
  await partyHost.connect();
  partyHost.send("room.create", { name: "PartyHost", role: "player", gameId: "most-likely" });
  const partyCreated = await partyHost.next((m) => m.type === "room.created");
  const partyCode = partyCreated.data.room.code;
  partyHost.send("player.ready", { ready: true });
  await new Promise((resolve) => setTimeout(resolve, 120));
  partyHost.send("game.start", {});
  const partyTooFew = await partyHost.next(
    (m) => m.type === "error" && m.data.code === "BAD_PHASE",
  );
  check("人数不够时按目录拒绝开局", partyTooFew.data.message.includes("3 名"));

  const partyGuest = new Client("聚会玩家");
  await partyGuest.connect();
  partyGuest.send("room.join", {
    code: partyCode,
    name: "PartyGuest",
    role: "player",
    ready: true,
  });
  await partyGuest.next((m) => m.type === "room.state");
  partyHost.send("game.select", { gameId: "lockpick" });
  await partyHost.next((m) => m.type === "room.state" && m.data.gameId === "lockpick");
  partyHost.send("game.start", {});
  const partyStart = await partyHost.next((m) => m.type === "room.state" && m.data.party);
  check(
    "聚会游戏开局下发 party 视图",
    partyStart.data.party?.gameId === "lockpick" && partyStart.data.party.clues.length === 2,
  );
  const guestStart = await partyGuest.next((m) => m.type === "room.state" && m.data.party);
  check(
    "每个人只拿到自己的线索",
    guestStart.data.party.clues.join("|") !== partyStart.data.party.clues.join("|"),
  );
  partyGuest.send("game.action", { action: { type: "digits", digits: [0, 0, 0, 0] } });
  const partyAction = await partyHost.next(
    (m) => m.type === "room.state" && m.data.party && m.data.party.lastGuess !== null,
  );
  check("聚会游戏动作走通", Array.isArray(partyAction.data.party.lastGuess));
  partyHost.send("game.back", {});
  const partyBack = await partyHost.next(
    (m) => m.type === "room.state" && m.data.party === null && m.data.room.phase === "lobby",
  );
  check("聚会游戏能回大厅", partyBack.data.room.phase === "lobby");
  // 狼人杀：6 人开局，编号 1–6，身份只发本人
  const wwHost = new Client("狼人杀房主");
  await wwHost.connect();
  wwHost.send("room.create", { name: "WolfHost", role: "player", gameId: "werewolf" });
  const wwCreated = await wwHost.next((m) => m.type === "room.created");
  const wwCode = wwCreated.data.room.code;
  const wwGuests = [];
  for (let index = 0; index < 5; index += 1) {
    const client = new Client(`狼人${index}`);
    await client.connect();
    client.send("room.join", { code: wwCode, name: `Wolf${index}`, role: "player", ready: true });
    await client.next((m) => m.type === "room.state");
    wwGuests.push(client);
  }
  wwHost.send("player.ready", { ready: true });
  await new Promise((resolve) => setTimeout(resolve, 120));
  wwHost.send("game.start", {});
  const wwStart = await wwHost.next((m) => m.type === "room.state" && m.data.party);
  const wwView = wwStart.data.party;
  check("狼人杀 6 人开局", wwView.gameId === "werewolf" && wwView.players.length === 6);
  check(
    "狼人杀编号 1–6",
    wwView.players.map((player) => player.number).join(",") === "1,2,3,4,5,6",
  );
  check(
    "狼人杀身份只发本人",
    Boolean(wwView.myRole) && wwView.players.every((player) => player.role === undefined),
  );
  // ---------- 027 键盘天空：目录状态为「开发中」，暂不开放 ----------
  const skHost = new Client("天空大屏");
  await skHost.connect();
  skHost.send("room.create", { name: "SkyHost", role: "screen", gameId: "skies" });
  const skCreated = await skHost.next((m) => m.type === "room.created");
  const skCode = skCreated.data.room.code;
  const skCreatedState = await skHost.next(
    (m) => m.type === "room.state" && m.data.room.code === skCode,
  );
  check("开发中游戏建房按未选游戏处理", skCreatedState.data.gameId === null);

  const skA = new Client("天空A");
  await skA.connect();
  skA.send("room.join", { code: skCode, name: "SkyA", role: "player", ready: true });
  await skA.next((m) => m.type === "room.state" && m.data.you?.name === "SkyA");

  skHost.send("game.select", { gameId: "skies" });
  const skSelectDenied = await skHost.next(
    (m) => m.type === "error" && m.data.code === "BAD_PHASE",
  );
  check("开发中游戏不能被选为游戏", /还没开放/.test(skSelectDenied.data.message));

  skA.send("player.update", { name: "天空A2" });
  const skAfterDenied = await skHost.next(
    (m) => m.type === "room.state" && m.data.room.players.some((p) => p.name === "天空A2"),
  );
  check("被拒绝后房间仍未选游戏", skAfterDenied.data.gameId === null);

  skHost.send("game.start", {});
  const skStartDenied = await skHost.next((m) => m.type === "error" && m.data.code === "BAD_PHASE");
  check("开发中游戏不能开局", /先选一个游戏/.test(skStartDenied.data.message));
  skHost.close();
  skA.close();

  console.log("\n手机摄像头（WebRTC 信令）");
  const camHost = new Client("摄像头大屏");
  await camHost.connect();
  camHost.send("room.create", { name: "CamHost", role: "screen" });
  const camCreated = await camHost.next((m) => m.type === "room.created");
  const camCode = camCreated.data.room.code;
  await camHost.next((m) => m.type === "room.state" && m.data.room.code === camCode);

  const camPlayer = new Client("普通玩家");
  await camPlayer.connect();
  camPlayer.send("room.join", { code: camCode, name: "CamPlayer", role: "player" });
  await camPlayer.next((m) => m.type === "room.state" && m.data.room.code === camCode);
  camPlayer.send("camera.watch", { active: true });
  const camPlayerDenied = await camPlayer.next(
    (m) => m.type === "error" && m.data.code === "BAD_PHASE",
  );
  check("普通玩家不能观看手机摄像头", /只有大屏/.test(camPlayerDenied.data.message));

  camHost.send("camera.watch", { active: true });
  const camWaiting = await camHost.next(
    (m) => m.type === "camera.peer" && m.data.connected === false,
  );
  check("大屏开始观看时摄像头未连接", camWaiting.data.connected === false);

  const previewBeforeCamera = await fetch(`${BASE}/api/rooms/${camCode}`).then((r) => r.json());
  const camPhone = new Client("手机摄像头");
  await camPhone.connect();
  camPhone.send("camera.join", { code: camCode });
  const camPeerReady = await camPhone.next(
    (m) => m.type === "camera.peer" && m.data.connected === true,
  );
  const camViewerSeesCamera = await camHost.next(
    (m) => m.type === "camera.peer" && m.data.connected === true,
  );
  check(
    "手机摄像头加入后两端互相看到",
    camPeerReady.data.connected && camViewerSeesCamera.data.connected,
  );

  const previewAfterCamera = await fetch(`${BASE}/api/rooms/${camCode}`).then((r) => r.json());
  check(
    "摄像头连接不改变座位和房态",
    JSON.stringify(previewBeforeCamera) === JSON.stringify(previewAfterCamera),
  );

  const camPhone2 = new Client("第二台手机");
  await camPhone2.connect();
  camPhone2.send("camera.join", { code: camCode });
  const camBusy = await camPhone2.next((m) => m.type === "error" && m.data.code === "BAD_PHASE");
  check("同一个房间只允许一路手机摄像头", /已有另一台手机/.test(camBusy.data.message));

  const offer = { type: "offer", sdp: "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n" };
  camPhone.send("camera.signal", { description: offer });
  const relayedOffer = await camHost.next((m) => m.type === "camera.signal");
  check(
    "手机 offer 只转发给大屏",
    relayedOffer.data.description.type === "offer" &&
      relayedOffer.data.description.sdp === offer.sdp,
  );

  const answer = { type: "answer", sdp: "v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\n" };
  camHost.send("camera.signal", { description: answer });
  const relayedAnswer = await camPhone.next((m) => m.type === "camera.signal");
  check(
    "大屏 answer 只转发给手机",
    relayedAnswer.data.description.type === "answer" &&
      relayedAnswer.data.description.sdp === answer.sdp,
  );

  const otherScreen = new Client("另一块大屏");
  await otherScreen.connect();
  otherScreen.send("room.join", { code: camCode, name: "CamScreen2", role: "spectator" });
  await otherScreen.next((m) => m.type === "room.state" && m.data.room.code === camCode);
  otherScreen.send("camera.watch", { active: true });
  const viewerBusy = await otherScreen.next(
    (m) => m.type === "error" && m.data.code === "BAD_PHASE",
  );
  check("同一个房间只允许一块大屏观看", /另一块大屏/.test(viewerBusy.data.message));

  camHost.send("camera.watch", { active: false });
  const camViewerLeft = await camPhone.next(
    (m) => m.type === "camera.peer" && m.data.connected === false,
  );
  check("大屏停止观看后手机收到对端离线", camViewerLeft.data.connected === false);

  camHost.send("camera.watch", { active: true });
  await camPhone.next((m) => m.type === "camera.peer" && m.data.connected === true);
  camPhone.close();
  const viewerPeerGone = await camHost.next(
    (m) => m.type === "camera.peer" && m.data.connected === false,
  );
  check("手机摄像头断开后大屏收到对端离线", viewerPeerGone.data.connected === false);

  camPhone2.close();
  otherScreen.close();
  camPlayer.close();
  camHost.close();

  wwHost.close();
  for (const client of wwGuests) client.close();
  partyHost.close();
  partyGuest.close();
  seatHost.close();
  sitterA.close();
  sitterB.close();
  sitterScreen.close();
  sitterReconnect.close();

  host.close();
  guest2.close();
  carol.close();
  stranger.close();

  await new Promise((resolve) => setTimeout(resolve, 800));
  const list3 = await fetch(`${BASE}/api/rooms`).then((r) => r.json());
  check("全员离线后房间从列表消失", !list3.rooms.some((room) => room.code === code));

  console.log(`\n通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length > 0) {
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
