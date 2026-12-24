/**
 * 复现：party 游戏玩家断线重连后，party 视图 connected 不恢复（hub reconnect 分支漏了 record.party?.setConnected(id,true)）。
 *
 * 用的是独立房间，不碰 AI 对局那个房间。
 * 运行：node .tmp/ai-playtest/repro-reconnect.mjs
 */
import WebSocket from "ws";

const BASE = process.env.PLAYGO_BASE ?? "http://127.0.0.1:8791";
const WS_URL = `${BASE.replace(/^http/, "ws")}/ws`;

class C {
  constructor(label) {
    this.label = label;
    this.state = null;
    this.token = null;
    this.msgs = [];
  }
  async connect() {
    const ws = new WebSocket(WS_URL);
    this.ws = ws;
    ws.on("message", (raw) => {
      let m;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (m.type === "room.state") {
        this.state = m.data;
        this.token = m.data.token ?? this.token;
      } else if (m.type === "error") {
        this.msgs.push(m.data);
        console.log(`[${this.label}] error`, m.data.code, m.data.message);
      }
    });
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
  }
  send(type, data = {}) {
    this.ws.send(JSON.stringify({ v: 1, type, data }));
  }
  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeoutMs = 12000, interval = 50) {
  const started = Date.now();
  let lastErr = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(interval);
  }
  throw new Error(`timeout waiting for ${label}${lastErr ? `: ${lastErr.message ?? lastErr}` : ""}`);
}

const out = {};
async function main() {
  const host = new C("host");
  await host.connect();
  host.send("room.create", { name: "复现-房主", role: "screen", gameId: "most-likely" });
  await waitFor(() => host.state, "host state");
  const code = host.state.room.code;
  const hostId = host.state.you.id;
  // 稍等房间广播完成
  await waitFor(() => host.state.you.role === "screen", "host screen");
  out.code = code;
  console.log("room", code);

  const names = ["复现-甲", "复现-乙", "复现-丙"];
  const players = [];
  for (const name of names) {
    const p = new C(name);
    await p.connect();
    p.send("room.join", { code, name, role: "player", ready: true });
    await waitFor(() => p.state && p.state.you?.name === name, `join ${name}`);
    players.push(p);
  }
  await sleep(200);
  host.send("game.start", {});
  await waitFor(() => host.state?.party?.gameId === "most-likely", "party started");
  await waitFor(() => host.state.party.phase === "vote", "vote phase", 10000);
  console.log("vote phase reached");

  // 丙掉线
  const carol = players[2];
  carol.close();
  await waitFor(
    () => host.state.party.players.find((p) => p.name === "复现-丙")?.connected === false,
    "carol connected=false after close",
  );
  console.log("carol offline: room.connected=", host.state.room.players.find((p) => p.name === "复现-丙")?.connected);

  // 丙带 token 重连
  const carol2 = new C("复现-丙(重连)");
  await carol2.connect();
  carol2.send("room.join", { code, token: carol.token });
  await waitFor(() => carol2.state?.you?.name === "复现-丙", "carol reconnect state");
  await sleep(300);

  const cv = carol2.state;
  const hv = host.state;
  out.reconnect = {
    carolRoomConnected: cv.room.players.find((p) => p.name === "复现-丙")?.connected,
    carolPartyConnected: cv.party.players.find((p) => p.name === "复现-丙")?.connected,
    hostRoomConnected: hv.room.players.find((p) => p.name === "复现-丙")?.connected,
    hostPartyConnected: hv.party.players.find((p) => p.name === "复现-丙")?.connected,
    phase: cv.party.phase,
    votedIds: cv.party.votedIds,
    version: cv.version,
  };
  console.log("AFTER RECONNECT:", JSON.stringify(out.reconnect));

  // 甲、乙两人投票（丙不投）；connectedCount 本应=3，现在 party 只算 2 人 → 两票就提前 reveal
  const [a, b] = players;
  a.send("game.action", { action: { type: "vote", targetId: null } });
  await sleep(150);
  b.send("game.action", { action: { type: "vote", targetId: null } });
  await waitFor(() => carol2.state.party.phase === "reveal", "early reveal", 1500);
  out.earlyReveal = {
    phase: carol2.state.party.phase,
    votedIds: carol2.state.party.votedIds,
    carolId: carol2.state.you.id,
    carolHadVoted: carol2.state.party.votedIds.includes(carol2.state.you.id),
    tally: carol2.state.party.tally,
    scores: carol2.state.party.scores,
    version: carol2.state.version,
  };
  console.log("EARLY REVEAL:", JSON.stringify(out.earlyReveal));

  // 附加：等下一轮 vote，甲主动 room.leave，看 party 里甲的 connected 是否仍为 true
  await waitFor(() => carol2.state.party.phase === "vote", "next vote phase", 20000);
  await sleep(200);
  a.send("room.leave", {});
  await sleep(500);
  const cv2 = carol2.state;
  out.leaveRoom = {
    aInRoomPlayers: cv2.room.players.some((p) => p.name === "复现-甲"),
    aInPartyPlayers: cv2.party.players.some((p) => p.name === "复现-甲"),
    aPartyConnected: cv2.party.players.find((p) => p.name === "复现-甲")?.connected,
    phase: cv2.party.phase,
    votedIds: cv2.party.votedIds,
  };
  console.log("AFTER LEAVE:", JSON.stringify(out.leaveRoom));

  // 清理：关闭连接，等房间被服务端清理
  for (const p of [host, carol2, b]) p.close();
  console.log("RESULT_JSON " + JSON.stringify(out));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("REPRO FAILED", err?.stack ?? err);
    console.error("partial", JSON.stringify(out));
    process.exit(1);
  });
