import { randomUUID } from "node:crypto";
import type { WebSocket } from "ws";
import { z } from "zod";
import { checkPlayerCount, isPlayableGame } from "../shared/games";
import {
  type Avatar,
  type CameraDescription,
  type ChatMessage,
  type ClientMessage,
  type ColorAction,
  type DrawSettingsPatch,
  type ErrorCode,
  type GameAction,
  isRoomCode,
  MAX_CHAT_LEN,
  MAX_DRAW_WORD_LEN,
  MAX_DRAW_WORDS,
  MAX_NAME_LEN,
  MAX_PLAYERS,
  type PartyGameAction,
  type Player,
  PROTOCOL_VERSION,
  type Role,
  type ServerMessage,
  type UnoAction,
  type YiyuAction,
  type YiyuSettings,
} from "../shared/protocol";
import { ColorGame } from "./games/color";
import { DrawGame } from "./games/draw";
import { createPartyGame, isPartyGameId } from "./games/index";
import { isSkiesGame, type SkiesProgressSample } from "./games/skies";
import { UnoGame } from "./games/uno";
import { YiyuGame } from "./games/yiyu";
import type { RoomManager, RoomRecord } from "./rooms";

interface Conn {
  id: string;
  ws: WebSocket;
  /** 客户端 IP，用于限制房间码穷举；空字符串表示未知。 */
  ip: string;
  roomCode?: string;
  playerId?: string;
  alive: boolean;
  rateCount: number;
  rateResetAt: number;
  lastChatAt: number;
  /** 大厅移动节流：最多 20 次/秒 */
  lastMoveAt: number;
  /** 摄像头页使用的独立 WS：关联房间但不加入房间。 */
  cameraRoom?: string;
  /** 大屏端正在观看摄像头时记录房间码。 */
  cameraWatch?: string;
}

const RATE_LIMIT_PER_SEC = 40;
const CHAT_COOLDOWN_MS = 600;
const RECONNECT_GRACE_MS = 90_000;
/** 单 IP 每分钟最多失败多少次 join（房间不存在 / token 错误），防房间码穷举 */
const JOIN_FAILURES_PER_MIN = 30;
/** 单帧上限：拍颜色的照片是 base64，360px JPEG 大约 20–60 KB，留足余量 */
const MAX_FRAME_CHARS = 512 * 1024;

const roleSchema = z.enum(["screen", "player", "spectator"]);
const nameSchema = z.string().trim().min(1).max(MAX_NAME_LEN);
const avatarShape = z.object({
  text: z.string().trim().min(1).max(8),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

const createSchema = z.object({
  name: nameSchema,
  role: roleSchema,
  gameId: z.string().trim().max(32).optional(),
  avatar: avatarShape.optional(),
});
const joinSchema = z.object({
  code: z.string().trim().toUpperCase().refine(isRoomCode, "invalid room code"),
  name: nameSchema.optional(),
  role: roleSchema.optional(),
  token: z.string().length(32).optional(),
  avatar: avatarShape.optional(),
  seat: z
    .number()
    .int()
    .min(0)
    .max(MAX_PLAYERS - 1)
    .optional(),
  ready: z.boolean().optional(),
});
const readySchema = z.object({ ready: z.boolean() });
const moveSchema = z.object({
  x: z.number().min(-6).max(6),
  z: z.number().min(-6).max(6),
  // 朝向由服务端归一化；这里只拒绝非有限值，避免客户端角度累积后被整帧判死
  facing: z.number().finite().optional(),
});
const profileSchema = z.object({
  name: nameSchema.optional(),
  avatar: avatarShape.optional(),
});
const chatSchema = z.object({ text: z.string().trim().min(1).max(MAX_CHAT_LEN) });
const kickSchema = z.object({ playerId: z.string().trim().min(1).max(64) });
const hostPlaysSchema = z.object({ enabled: z.boolean() });
const pingSchema = z.object({ t: z.number() });
const selectGameSchema = z.object({ gameId: z.string().trim().min(1).max(32) });
const settingsSchema = z.object({
  settings: z
    .object({
      targetScore: z.number().int().min(3).max(20),
      roundSeconds: z.number().int().min(15).max(180),
    })
    .optional(),
  draw: z
    .object({
      roundsPerPlayer: z.number().int().min(1).max(3),
      roundSeconds: z.number().int().min(30).max(180),
      customWords: z
        .array(z.string().trim().min(1).max(MAX_DRAW_WORD_LEN))
        .max(MAX_DRAW_WORDS)
        .optional(),
    })
    .optional(),
});
const gameActionSchema = z.object({
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("correct") }),
    z.object({ type: z.literal("skip") }),
    z.object({ type: z.literal("guess"), text: z.string().trim().min(1).max(24) }),
    z.object({
      type: z.literal("play"),
      cardId: z.string().min(1).max(16),
      color: z.enum(["red", "yellow", "green", "blue"]).optional(),
    }),
    z.object({ type: z.literal("draw") }),
    z.object({ type: z.literal("pass") }),
    z.object({
      type: z.literal("stroke"),
      strokeId: z.string().min(1).max(24),
      points: z
        .array(z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }))
        .min(1)
        .max(200),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      width: z.number().min(1).max(24),
      start: z.boolean(),
    }),
    z.object({ type: z.literal("clear") }),
    z.object({
      type: z.literal("shoot"),
      rgb: z.object({
        r: z.number().min(0).max(255),
        g: z.number().min(0).max(255),
        b: z.number().min(0).max(255),
      }),
      photo: z.string().min(32).max(320_000),
    }),
    // 聚会游戏：动作类型不多，统一放在一个联合里，具体由对应引擎校验
    z.object({ type: z.literal("word"), text: z.string().trim().min(1).max(12) }),
    z.object({
      type: z.literal("vote"),
      targetId: z.string().trim().min(1).max(64).nullable().optional(),
      chainId: z.string().trim().min(1).max(64).optional(),
    }),
    z.object({ type: z.literal("next") }),
    z.object({
      type: z.literal("write"),
      lines: z.array(z.string().trim().min(1).max(40)).length(3),
    }),
    z.object({ type: z.literal("tap") }),
    z.object({ type: z.literal("cut"), wireIndex: z.number().int().min(0).max(8) }),
    z.object({ type: z.literal("press"), buttonIndex: z.number().int().min(0).max(8) }),
    z.object({ type: z.literal("dial"), value: z.number().int().min(0).max(9) }),
    z.object({ type: z.literal("submit") }),
    z.object({
      type: z.literal("digits"),
      digits: z.array(z.number().int().min(0).max(9)).length(4),
    }),
    z.object({ type: z.literal("guard"), targetId: z.string().trim().min(1).max(64).nullable() }),
    z.object({
      type: z.literal("wolf-kill"),
      targetId: z.string().trim().min(1).max(64).nullable(),
    }),
    z.object({
      type: z.literal("witch"),
      action: z.enum(["save", "poison", "none"]),
      targetId: z.string().trim().min(1).max(64).optional(),
    }),
    z.object({ type: z.literal("seer"), targetId: z.string().trim().min(1).max(64) }),
    z.object({ type: z.literal("hunter"), targetId: z.string().trim().min(1).max(64).nullable() }),
    z.object({
      type: z.literal("skies.finish"),
      round: z.number().int().min(1).max(9),
      time: z.number().min(0).max(600),
      log: z.string().min(8).max(20_000),
    }),
  ]),
});

/** 键盘天空：10Hz 进度上报，只用于展示 */
const skiesProgressSchema = z.object({
  round: z.number().int().min(1).max(9),
  seq: z.number().int().min(0).max(1_000_000),
  s: z.number().min(-16).max(256),
  x: z.number().min(-24).max(24),
  y: z.number().min(-8).max(24),
  finished: z.boolean(),
});

const cameraJoinSchema = z.object({
  code: z.string().trim().toUpperCase().refine(isRoomCode, "invalid room code"),
});
const cameraWatchSchema = z.object({ active: z.boolean() });
const cameraSignalSchema = z.object({
  description: z.object({
    type: z.enum(["offer", "answer"]),
    sdp: z.string().min(1).max(60_000),
  }),
});

type Parsed = { kind: "ok"; msg: ClientMessage } | { kind: "invalid" } | { kind: "unknown" };

function parseClientMessage(raw: string): Parsed {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { kind: "invalid" };
  }
  if (typeof data !== "object" || data === null) return { kind: "invalid" };
  const msg = data as Record<string, unknown>;
  if (msg.v !== 1 || typeof msg.type !== "string") return { kind: "invalid" };

  const base = { v: 1 as const, id: typeof msg.id === "string" ? msg.id : undefined };

  switch (msg.type) {
    case "room.create": {
      const parsed = createSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "room.create", data: parsed.data } };
    }
    case "room.join": {
      const parsed = joinSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "room.join", data: parsed.data } };
    }
    case "room.leave":
      return { kind: "ok", msg: { ...base, type: "room.leave", data: {} } };
    case "player.ready": {
      const parsed = readySchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "player.ready", data: parsed.data } };
    }
    case "player.move": {
      const parsed = moveSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "player.move", data: parsed.data } };
    }
    case "player.update": {
      const parsed = profileSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "player.update", data: parsed.data } };
    }
    case "player.kick": {
      const parsed = kickSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "player.kick", data: parsed.data } };
    }
    case "room.hostplays": {
      const parsed = hostPlaysSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "room.hostplays", data: parsed.data } };
    }
    case "chat.send": {
      const parsed = chatSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "chat.send", data: parsed.data } };
    }
    case "game.select": {
      const parsed = selectGameSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "game.select", data: parsed.data } };
    }
    case "game.settings": {
      const parsed = settingsSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "game.settings", data: parsed.data } };
    }
    case "game.start":
      return { kind: "ok", msg: { ...base, type: "game.start", data: {} } };
    case "game.action": {
      const parsed = gameActionSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return {
        kind: "ok",
        msg: { ...base, type: "game.action", data: { action: parsed.data.action as GameAction } },
      };
    }
    case "game.back":
      return { kind: "ok", msg: { ...base, type: "game.back", data: {} } };
    case "skies.progress": {
      const parsed = skiesProgressSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "skies.progress", data: parsed.data } };
    }
    case "camera.join": {
      const parsed = cameraJoinSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "camera.join", data: parsed.data } };
    }
    case "camera.watch": {
      const parsed = cameraWatchSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "camera.watch", data: parsed.data } };
    }
    case "camera.signal": {
      const parsed = cameraSignalSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      const description = parsed.data.description as CameraDescription;
      return { kind: "ok", msg: { ...base, type: "camera.signal", data: { description } } };
    }
    case "ping": {
      const parsed = pingSchema.safeParse(msg.data);
      if (!parsed.success) return { kind: "invalid" };
      return { kind: "ok", msg: { ...base, type: "ping", data: parsed.data } };
    }
    default:
      return { kind: "unknown" };
  }
}

export class Hub {
  private readonly conns = new Map<string, Conn>();
  private readonly removalTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly joinFailures = new Map<string, { count: number; resetAt: number }>();
  /** 房间码 → 手机摄像头连接（独立于房间玩家） */
  private readonly cameraSources = new Map<string, Conn>();
  /** 房间码 → 正在观看摄像头的屏幕连接 */
  private readonly cameraViewers = new Map<string, Conn>();

  constructor(
    private readonly rooms: RoomManager,
    private readonly buildId: string,
    /** 0 表示不限制；公网部署时用 PLAYGO_MAX_ROOMS 限制总房间数。 */
    private readonly maxRooms = 0,
  ) {}

  attach(ws: WebSocket, ip = ""): void {
    const conn: Conn = {
      id: randomUUID(),
      ws,
      ip,
      alive: true,
      rateCount: 0,
      rateResetAt: 0,
      lastChatAt: 0,
      lastMoveAt: 0,
    };
    this.conns.set(conn.id, conn);

    this.send(conn, {
      v: 1,
      type: "welcome",
      data: {
        clientId: conn.id,
        protocol: PROTOCOL_VERSION,
        serverTime: Date.now(),
        buildId: this.buildId,
      },
    });

    ws.on("message", (raw) => {
      try {
        this.onMessage(conn, raw.toString());
      } catch (error) {
        console.error("[ws] message handler failed:", error);
        this.fail(conn, "INTERNAL", "服务端处理消息失败");
      }
    });
    ws.on("close", () => this.onClose(conn));
    ws.on("error", () => undefined);
    ws.on("pong", () => {
      conn.alive = true;
    });
  }

  /** 心跳：定期 ping，连续一轮没有 pong 就断开 */
  sweep(): void {
    const now = Date.now();
    for (const [ip, entry] of this.joinFailures) {
      if (now > entry.resetAt) this.joinFailures.delete(ip);
    }
    for (const conn of this.conns.values()) {
      if (!conn.alive) {
        conn.ws.terminate();
        continue;
      }
      conn.alive = false;
      try {
        conn.ws.ping();
      } catch {
        conn.ws.terminate();
      }
    }
  }

  /** 推进所有进行中的游戏（倒计时、揭晓后进入下一回合） */
  tickGames(now = Date.now()): void {
    for (const record of this.rooms.all()) {
      let changed = false;
      if (record.game?.tick(now)) changed = true;
      if (record.color?.tick(now)) changed = true;
      if (record.draw?.tick(now)) changed = true;
      if (record.party?.tick(now)) changed = true;
      if (!changed) continue;
      record.version += 1;
      this.broadcast(record.room.code);
    }
  }

  /**
   * 键盘天空：10Hz 位置帧。
   * 逐帧状态不走全量 room.state（那会是每秒几百次 viewFor + 整包广播），
   * 只把 id/位置/是否冲线这类公开数据推给房间。
   */
  tickFrames(): void {
    for (const record of this.rooms.all()) {
      const party = record.party;
      if (!isSkiesGame(party) || party.phase !== "race") continue;
      this.broadcastRaw(record.room.code, {
        v: 1,
        type: "skies.frame",
        data: party.frame(),
      });
    }
  }

  private onMessage(conn: Conn, raw: string): void {
    if (raw.length > MAX_FRAME_CHARS) {
      this.fail(conn, "PROTOCOL_ERROR", "消息过大");
      return;
    }

    const now = Date.now();
    if (now > conn.rateResetAt) {
      conn.rateCount = 0;
      conn.rateResetAt = now + 1000;
    }
    if (++conn.rateCount > RATE_LIMIT_PER_SEC) {
      this.replyError(conn, "RATE_LIMITED", "操作太频繁了");
      return;
    }

    const parsed = parseClientMessage(raw);
    if (parsed.kind === "unknown") return;
    if (parsed.kind === "invalid") {
      let type = "帧格式";
      try {
        const message = JSON.parse(raw) as { type?: unknown };
        if (typeof message?.type === "string") type = message.type.slice(0, 32);
      } catch {
        /* ignore */
      }
      console.warn("[hub] 无法解析的消息", type);
      this.fail(
        conn,
        "PROTOCOL_ERROR",
        type === "帧格式" ? "无法解析的消息" : `无法解析的消息（${type}）`,
      );
      return;
    }

    switch (parsed.msg.type) {
      case "room.create":
        return void this.createRoom(
          conn,
          parsed.msg.data.name,
          parsed.msg.data.role,
          parsed.msg.data.gameId,
          parsed.msg.data.avatar,
        );
      case "room.join":
        return void this.joinRoom(conn, parsed.msg.data);
      case "room.leave":
        return void this.leaveRoom(conn);
      case "player.ready":
        return void this.setReady(conn, parsed.msg.data.ready);
      case "player.move":
        return void this.movePlayer(conn, parsed.msg.data);
      case "player.update":
        return void this.setProfile(conn, parsed.msg.data);
      case "player.kick":
        return void this.kickPlayer(conn, parsed.msg.data.playerId);
      case "room.hostplays":
        return void this.setHostPlays(conn, parsed.msg.data.enabled);
      case "chat.send":
        return void this.chat(conn, parsed.msg.data.text);
      case "game.select":
        return void this.selectGame(conn, parsed.msg.data.gameId);
      case "game.settings":
        return void this.setSettings(conn, parsed.msg.data);
      case "game.start":
        return void this.startGame(conn);
      case "game.action":
        return void this.gameAction(conn, parsed.msg.data.action);
      case "game.back":
        return void this.backToLobby(conn);
      case "skies.progress":
        return void this.skiesProgress(conn, parsed.msg.data);
      case "camera.join":
        return void this.joinCamera(conn, parsed.msg.data.code);
      case "camera.watch":
        return void this.watchCamera(conn, parsed.msg.data.active);
      case "camera.signal":
        return void this.relayCameraSignal(conn, parsed.msg.data.description);
      case "ping":
        return void this.send(conn, {
          v: 1,
          type: "pong",
          data: { t: parsed.msg.data.t, serverTime: Date.now() },
        });
    }
  }

  private createRoom(conn: Conn, name: string, role: Role, gameId?: string, avatar?: Avatar): void {
    if (conn.roomCode) {
      this.replyError(conn, "BAD_PHASE", "你已经在一个房间里了");
      return;
    }
    if (this.maxRooms > 0 && this.rooms.size >= this.maxRooms) {
      this.replyError(conn, "ROOM_FULL", "服务器房间已满，请稍后再试");
      return;
    }
    const initialGame = gameId && isPlayableGame(gameId) ? gameId : null;
    const { record, player, token } = this.rooms.create(name, role, initialGame, avatar);
    this.bind(conn, record.room.code, player.id);
    this.send(conn, {
      v: 1,
      type: "room.created",
      data: { room: record.room, you: player, token },
    });
    this.broadcast(record.room.code);
  }

  private joinRoom(
    conn: Conn,
    data: {
      code: string;
      name?: string;
      role?: Role;
      token?: string;
      avatar?: Avatar;
      seat?: number;
      ready?: boolean;
    },
  ): void {
    if (conn.roomCode) {
      this.replyError(conn, "BAD_PHASE", "你已经在一个房间里了");
      return;
    }

    if (this.joinBlocked(conn.ip)) {
      this.replyError(conn, "RATE_LIMITED", "尝试次数太多，请稍后再试");
      return;
    }

    const result = data.token
      ? this.rooms.reconnect(data.code, data.token)
      : this.rooms.join(data.code, data.name ?? "", data.role ?? "player", data.avatar, {
          seat: data.seat,
          ready: data.ready,
        });

    if (!result.ok) {
      if (result.error === "ROOM_NOT_FOUND" || result.error === "BAD_TOKEN") {
        this.recordJoinFailure(conn.ip);
      }
      this.replyError(conn, result.error, this.joinErrorMessage(result.error));
      return;
    }

    // 同一玩家在别处重连：先解绑旧连接，避免它触发掉线
    for (const other of this.conns.values()) {
      if (other !== conn && other.roomCode === data.code && other.playerId === result.player.id) {
        other.playerId = undefined;
        other.roomCode = undefined;
        try {
          other.ws.close(4001, "replaced");
        } catch {
          /* ignore */
        }
      }
    }

    this.bind(conn, data.code, result.player.id);
    this.clearRemovalTimer(data.code, result.player.id);
    result.record.game?.setConnected(result.player.id, true);
    result.record.uno?.setConnected(result.player.id, true);
    result.record.color?.setConnected(result.player.id, true);
    result.record.draw?.setConnected(result.player.id, true);
    const isScreen = result.player.role !== "player";
    result.record.game?.setScreen(result.player.id, isScreen);
    result.record.color?.setScreen(result.player.id, isScreen);
    this.send(conn, this.stateFor(result.record, result.player));
    this.broadcast(data.code);
  }

  private leaveRoom(conn: Conn): void {
    const { roomCode, playerId } = conn;
    if (!roomCode || !playerId) return;
    this.detachCameraViewer(conn);
    conn.roomCode = undefined;
    conn.playerId = undefined;
    this.clearRemovalTimer(roomCode, playerId);
    const record = this.rooms.get(roomCode);
    record?.game?.setConnected(playerId, false);
    record?.uno?.setConnected(playerId, false);
    record?.color?.setConnected(playerId, false);
    record?.draw?.setConnected(playerId, false);
    this.rooms.removePlayer(roomCode, playerId);
    this.broadcast(roomCode);
  }

  private setReady(conn: Conn, ready: boolean): void {
    const { roomCode, playerId } = conn;
    if (!roomCode || !playerId) return;
    if (!this.rooms.setReady(roomCode, playerId, ready)) return;
    this.broadcast(roomCode);
  }

  /** 大厅像素房的位置是装饰性的，服务端只做边界校验和节流，不参与游戏规则 */
  private movePlayer(conn: Conn, data: { x: number; z: number; facing?: number }): void {
    const { roomCode, playerId } = conn;
    if (!roomCode || !playerId) return;
    const record = this.rooms.get(roomCode);
    const player = record?.room.players.find((item) => item.id === playerId);
    if (!record || !player) return;
    if (record.room.phase !== "lobby" || player.role === "spectator") return;
    const now = Date.now();
    if (now - conn.lastMoveAt < 50) return;
    conn.lastMoveAt = now;

    player.x = Math.round(Math.min(5.2, Math.max(-5.2, data.x)) * 100) / 100;
    player.z = Math.round(Math.min(4.2, Math.max(-4.2, data.z)) * 100) / 100;
    const facing = data.facing ?? player.facing ?? 0;
    player.facing = Math.round(Math.atan2(Math.sin(facing), Math.cos(facing)) * 100) / 100;
    record.lastActiveAt = now;
    this.broadcastRaw(roomCode, {
      v: 1,
      type: "player.moved",
      data: { playerId: playerId, x: player.x, z: player.z, facing: player.facing },
    });
  }

  private setProfile(conn: Conn, data: { name?: string; avatar?: Avatar }): void {
    const { roomCode, playerId } = conn;
    if (!roomCode || !playerId) return;
    const record = this.rooms.get(roomCode);
    const player = record?.room.players.find((item) => item.id === playerId);
    if (!record || !player) return;

    if (data.name) {
      const name = data.name.trim().slice(0, MAX_NAME_LEN);
      const taken = record.room.players.some(
        (item) => item.id !== player.id && item.name.toLowerCase() === name.toLowerCase(),
      );
      if (name && !taken) player.name = name;
    }

    if (data.avatar) {
      const text = [...data.avatar.text.trim()].slice(0, 2).join("");
      if (text) {
        player.avatar = { text, color: data.avatar.color.toLowerCase() };
      }
    }

    record.version += 1;
    record.lastActiveAt = Date.now();
    this.broadcast(roomCode);
  }

  /** 房主移出玩家：仅大厅，token 立即失效，被移出者的连接收到 KICKED 后关闭 */
  private kickPlayer(conn: Conn, playerId: string): void {
    const record = this.roomOf(conn);
    if (!record) {
      this.replyError(conn, "ROOM_NOT_FOUND", "房间已失效，请重新创建");
      return;
    }
    if (!this.isHost(conn, record)) return;
    if (record.room.phase !== "lobby") {
      this.replyError(conn, "BAD_PHASE", "游戏进行中不能移出玩家，先结束本局");
      return;
    }
    if (playerId === record.room.hostId || playerId === conn.playerId) {
      this.replyError(conn, "BAD_PHASE", "不能移出房主");
      return;
    }
    const player = record.room.players.find((item) => item.id === playerId);
    if (!player) {
      this.replyError(conn, "BAD_PHASE", "玩家不在房间里");
      return;
    }

    this.clearRemovalTimer(record.room.code, playerId);
    for (const target of this.conns.values()) {
      if (target.roomCode !== record.room.code || target.playerId !== playerId) continue;
      // 先解绑，避免关闭连接时又把这个玩家标记成掉线/安排清理
      target.roomCode = undefined;
      target.playerId = undefined;
      this.fail(target, "KICKED", "你被房主移出房间");
    }

    this.rooms.removePlayer(record.room.code, playerId);
    this.broadcast(record.room.code);
  }

  /** 房主切换是否参赛：仅大厅，参赛后自动 ready 并进入参赛名单 */
  private setHostPlays(conn: Conn, enabled: boolean): void {
    const record = this.roomOf(conn);
    if (!record) {
      this.replyError(conn, "ROOM_NOT_FOUND", "房间已失效，请重新创建");
      return;
    }
    if (!this.isHost(conn, record)) return;
    if (record.room.phase !== "lobby") {
      this.replyError(conn, "BAD_PHASE", "游戏进行中不能切换房主参赛");
      return;
    }
    this.rooms.setHostPlays(record.room.code, enabled);
    this.broadcast(record.room.code);
  }

  private chat(conn: Conn, text: string): void {
    const { roomCode, playerId } = conn;
    if (!roomCode || !playerId) return;

    const now = Date.now();
    if (now - conn.lastChatAt < CHAT_COOLDOWN_MS) {
      this.replyError(conn, "RATE_LIMITED", "说慢一点");
      return;
    }
    conn.lastChatAt = now;

    const record = this.rooms.get(roomCode);
    const player = record?.room.players.find((p) => p.id === playerId);
    if (!record || !player) return;

    const message: ChatMessage = {
      id: randomUUID(),
      from: player.id,
      name: player.name,
      text: text.slice(0, MAX_CHAT_LEN),
      ts: now,
    };
    this.broadcastRaw(roomCode, { v: 1, type: "chat.message", data: message });
    this.rooms.touch(roomCode);
  }

  private selectGame(conn: Conn, gameId: string): void {
    const record = this.roomOf(conn);
    if (!record) {
      this.replyError(conn, "ROOM_NOT_FOUND", "房间已失效，请重新创建");
      return;
    }
    if (!this.isHost(conn, record)) return;
    if (record.room.phase !== "lobby") {
      this.replyError(conn, "BAD_PHASE", "游戏进行中不能换游戏");
      return;
    }
    if (!isPlayableGame(gameId)) {
      this.replyError(conn, "BAD_PHASE", "这个游戏还没开放");
      return;
    }
    record.gameId = gameId;
    record.version += 1;
    this.broadcast(record.room.code);
  }

  private setSettings(
    conn: Conn,
    data: { settings?: YiyuSettings; draw?: DrawSettingsPatch },
  ): void {
    const record = this.roomOf(conn);
    if (!record) {
      this.replyError(conn, "ROOM_NOT_FOUND", "房间已失效，请重新创建");
      return;
    }
    if (!this.isHost(conn, record)) return;
    if (record.room.phase !== "lobby") {
      this.replyError(conn, "BAD_PHASE", "开局后不能再改规则");
      return;
    }
    if (data.settings) this.rooms.setSettings(record.room.code, data.settings);
    if (data.draw) {
      this.rooms.setDrawSettings(record.room.code, {
        ...record.drawSettings,
        roundsPerPlayer: data.draw.roundsPerPlayer,
        roundSeconds: data.draw.roundSeconds,
        customWords: data.draw.customWords ?? record.drawSettings.customWords,
      });
    }
    this.broadcast(record.room.code);
  }

  private startGame(conn: Conn): void {
    const record = this.roomOf(conn);
    if (!record) {
      this.replyError(conn, "ROOM_NOT_FOUND", "房间已失效，请重新创建");
      return;
    }
    if (!this.isHost(conn, record)) return;

    const ended =
      record.game?.phase === "ended" ||
      record.uno?.phase === "ended" ||
      record.color?.phase === "ended" ||
      record.draw?.phase === "ended" ||
      record.party?.phase === "ended";
    if (record.room.phase === "playing" && !ended) {
      this.replyError(conn, "BAD_PHASE", "游戏已经开始了");
      return;
    }
    if (!record.gameId || !isPlayableGame(record.gameId)) {
      this.replyError(conn, "BAD_PHASE", "先选一个游戏");
      return;
    }

    // 参赛者是 role=player 的在线玩家；房主参赛时也包含房主
    const participants = record.room.players.filter((player) => player.role === "player");
    const connected = participants.filter((player) => player.connected);
    const countError = checkPlayerCount(record.gameId, connected.length);
    if (countError) {
      this.replyError(conn, "BAD_PHASE", countError);
      return;
    }
    const notReady = connected.filter((player) => !player.ready);
    if (!ended && notReady.length > 0) {
      this.replyError(
        conn,
        "BAD_PHASE",
        `还有 ${notReady.length} 人没准备，房主可以先移出未准备的玩家`,
      );
      return;
    }

    // 大屏（独立观战席或未参赛房主）只做展示，不进入参赛名单
    const screenIds = record.room.players
      .filter((player) => player.role !== "player" && player.connected)
      .map((player) => player.id);

    if (isPartyGameId(record.gameId)) {
      const party = createPartyGame(record.gameId, connected, Date.now());
      if (!party) {
        this.replyError(conn, "BAD_PHASE", "这个游戏还没做好");
        return;
      }
      record.party = party;
      record.game = null;
      record.uno = null;
      record.color = null;
      record.draw = null;
    } else if (record.gameId === "uno") {
      record.uno = new UnoGame(connected, Date.now());
      record.game = null;
      record.color = null;
      record.draw = null;
      record.party = null;
    } else if (record.gameId === "color") {
      record.color = new ColorGame(
        connected,
        {
          hostId: record.room.hostId,
          screenIds,
          rounds: 3,
          shootSeconds: 40,
        },
        Date.now(),
      );
      record.game = null;
      record.uno = null;
      record.draw = null;
      record.party = null;
    } else if (record.gameId === "draw") {
      // 离线玩家不进入本局，也不占画手轮次
      record.draw = new DrawGame(connected, { ...record.drawSettings }, Date.now());
      record.game = null;
      record.uno = null;
      record.color = null;
      record.party = null;
    } else {
      record.game = new YiyuGame(
        connected,
        {
          ...record.settings,
          hostId: record.room.hostId,
          hostPlays: record.room.hostPlays,
          screenIds,
        },
        Date.now(),
      );
      record.uno = null;
      record.color = null;
      record.draw = null;
      record.party = null;
    }
    record.room.phase = "playing";
    record.version += 1;
    this.broadcast(record.room.code);
  }

  private gameAction(conn: Conn, action: GameAction): void {
    const record = this.roomOf(conn);
    if (record?.room.phase !== "playing" || !conn.playerId) return;

    const now = Date.now();
    let changed = false;
    if (record.party) {
      changed = record.party.action(conn.playerId, action as PartyGameAction, now);
    } else if (record.game) {
      if (action.type === "stroke") {
        const delta = record.game.stroke(conn.playerId, action);
        if (delta) {
          this.broadcastRaw(record.room.code, { v: 1, type: "draw.delta", data: delta });
        }
        return;
      }
      if (action.type === "clear") {
        if (record.game.clear(conn.playerId)) {
          this.broadcastRaw(record.room.code, { v: 1, type: "draw.clear", data: {} });
        }
        return;
      }
      changed = record.game.action(conn.playerId, action as YiyuAction, now);
    } else if (record.uno) {
      changed = record.uno.action(conn.playerId, action as UnoAction, now);
    } else if (record.color) {
      changed = record.color.action(conn.playerId, action as ColorAction, now);
    } else if (record.draw) {
      if (action.type === "stroke") {
        const delta = record.draw.stroke(conn.playerId, action);
        if (delta) {
          this.broadcastRaw(record.room.code, { v: 1, type: "draw.delta", data: delta });
        }
        return;
      }
      if (action.type === "clear") {
        if (record.draw.clear(conn.playerId)) {
          this.broadcastRaw(record.room.code, { v: 1, type: "draw.clear", data: {} });
        }
        return;
      }
      if (action.type === "guess") {
        changed = record.draw.guess(conn.playerId, action.text, now);
      }
    }

    if (changed) {
      record.version += 1;
      this.broadcast(record.room.code);
    }
  }

  private skiesProgress(conn: Conn, sample: SkiesProgressSample): void {
    const record = this.roomOf(conn);
    if (record?.room.phase !== "playing" || !conn.playerId) return;
    const party = record.party;
    if (!isSkiesGame(party)) return;
    party.progress(conn.playerId, sample);
  }

  /** 手机摄像头页用独立连接加入信令配对；不进入 room.players / room.state。 */
  private joinCamera(conn: Conn, code: string): void {
    if (!this.rooms.get(code)) {
      this.replyError(conn, "ROOM_NOT_FOUND", "房间已失效，请重新创建");
      return;
    }
    if (conn.roomCode) {
      this.replyError(conn, "BAD_PHASE", "请在大屏上打开二维码，再用手机单独打开摄像头页面");
      return;
    }
    if (conn.cameraRoom) {
      if (conn.cameraRoom === code) {
        this.sendCameraPeerState(code);
        return;
      }
      this.replyError(conn, "BAD_PHASE", "这个页面已经在当摄像头了");
      return;
    }
    const current = this.cameraSources.get(code);
    if (current && current !== conn) {
      this.replyError(conn, "BAD_PHASE", "已有另一台手机在当摄像头，请先在那边停止");
      return;
    }
    this.cameraSources.set(code, conn);
    conn.cameraRoom = code;
    this.sendCameraPeerState(code);
  }

  /** 只有 screen / spectator 角色的大屏端能观看摄像头。 */
  private watchCamera(conn: Conn, active: boolean): void {
    const code = conn.roomCode;
    const record = code ? this.rooms.get(code) : undefined;
    const player = record?.room.players.find((item) => item.id === conn.playerId);
    if (!code || !record || !player) {
      if (active) this.replyError(conn, "BAD_PHASE", "只有大屏可以查看手机摄像头");
      return;
    }
    if (active) {
      if (player.role === "player") {
        this.replyError(conn, "BAD_PHASE", "只有大屏可以查看手机摄像头");
        return;
      }
      const current = this.cameraViewers.get(code);
      if (current && current !== conn) {
        this.replyError(conn, "BAD_PHASE", "另一块大屏正在查看手机摄像头");
        return;
      }
      if (current === conn) return;
      this.cameraViewers.set(code, conn);
      conn.cameraWatch = code;
      this.sendCameraPeerState(code);
      return;
    }
    if (conn.cameraWatch !== code) return;
    conn.cameraWatch = undefined;
    if (this.cameraViewers.get(code) === conn) {
      this.cameraViewers.delete(code);
      this.sendCameraPeerState(code);
    }
  }

  /** WebRTC SDP 只做配对转发；不解析内容、不缓存旧信令。 */
  private relayCameraSignal(conn: Conn, description: CameraDescription): void {
    let target: Conn | undefined;
    if (conn.cameraRoom && this.cameraSources.get(conn.cameraRoom) === conn) {
      if (description.type !== "offer") {
        this.replyError(conn, "BAD_PHASE", "摄像头只能发送 offer");
        return;
      }
      target = this.cameraViewers.get(conn.cameraRoom);
    } else if (conn.cameraWatch && this.cameraViewers.get(conn.cameraWatch) === conn) {
      if (description.type !== "answer") {
        this.replyError(conn, "BAD_PHASE", "大屏只能回复 answer");
        return;
      }
      target = this.cameraSources.get(conn.cameraWatch);
    } else {
      this.replyError(conn, "BAD_PHASE", "还没有连接手机摄像头");
      return;
    }
    if (!target) return;
    this.send(target, { v: 1, type: "camera.signal", data: { description } });
  }

  private sendCameraPeerState(code: string): void {
    const camera = this.cameraSources.get(code);
    const viewer = this.cameraViewers.get(code);
    if (viewer) {
      this.send(viewer, { v: 1, type: "camera.peer", data: { connected: Boolean(camera) } });
    }
    if (camera) {
      this.send(camera, { v: 1, type: "camera.peer", data: { connected: Boolean(viewer) } });
    }
  }

  private detachCameraViewer(conn: Conn): void {
    const code = conn.cameraWatch;
    if (!code) return;
    conn.cameraWatch = undefined;
    if (this.cameraViewers.get(code) !== conn) return;
    this.cameraViewers.delete(code);
    this.sendCameraPeerState(code);
  }

  private detachCameraSource(conn: Conn): void {
    const code = conn.cameraRoom;
    if (!code) return;
    conn.cameraRoom = undefined;
    if (this.cameraSources.get(code) !== conn) return;
    this.cameraSources.delete(code);
    this.sendCameraPeerState(code);
  }

  private backToLobby(conn: Conn): void {
    const record = this.roomOf(conn);
    if (!record) return;
    if (!this.isHost(conn, record)) return;
    if (record.room.phase === "lobby") return;

    record.room.phase = "lobby";
    record.game = null;
    record.uno = null;
    record.color = null;
    record.draw = null;
    record.party = null;
    for (const player of record.room.players) player.ready = false;
    // 房主参赛是房间规则，不是一次性的准备动作；回大厅后保持参赛并自动 ready
    if (record.room.hostPlays) {
      const host = record.room.players.find((player) => player.id === record.room.hostId);
      if (host) host.ready = true;
    }
    record.version += 1;
    this.broadcast(record.room.code);
  }

  private onClose(conn: Conn): void {
    this.conns.delete(conn.id);
    this.detachCameraViewer(conn);
    this.detachCameraSource(conn);

    const { roomCode, playerId } = conn;
    if (!roomCode || !playerId) return;

    const record = this.rooms.get(roomCode);
    const player = record?.room.players.find((p) => p.id === playerId);
    if (!record || !player) return;

    player.connected = false;
    record.game?.setConnected(playerId, false);
    record.uno?.setConnected(playerId, false);
    record.color?.setConnected(playerId, false);
    record.draw?.setConnected(playerId, false);
    record.party?.setConnected(playerId, false);
    record.version += 1;
    this.broadcast(roomCode);
    this.scheduleRemoval(roomCode, playerId);
  }

  private scheduleRemoval(code: string, playerId: string): void {
    const key = `${code}:${playerId}`;
    this.clearRemovalTimer(code, playerId);

    const timer = setTimeout(() => {
      this.removalTimers.delete(key);
      const record = this.rooms.get(code);
      const player = record?.room.players.find((p) => p.id === playerId);
      if (!record || !player || player.connected) return;
      this.rooms.removePlayer(code, playerId);
      this.broadcast(code);
    }, RECONNECT_GRACE_MS);

    (timer as { unref?: () => void }).unref?.();
    this.removalTimers.set(key, timer);
  }

  private clearRemovalTimer(code: string, playerId: string): void {
    const key = `${code}:${playerId}`;
    const timer = this.removalTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.removalTimers.delete(key);
    }
  }

  private roomOf(conn: Conn): RoomRecord | undefined {
    return conn.roomCode ? this.rooms.get(conn.roomCode) : undefined;
  }

  private isHost(conn: Conn, record: RoomRecord): boolean {
    if (record.room.hostId === conn.playerId) return true;
    this.replyError(conn, "NOT_HOST", "只有房主能做这个操作");
    return false;
  }

  private bind(conn: Conn, code: string, playerId: string): void {
    conn.roomCode = code;
    conn.playerId = playerId;
  }

  private stateFor(record: RoomRecord, player: Player): ServerMessage {
    return {
      v: 1,
      type: "room.state",
      data: {
        room: {
          ...record.room,
          players: record.room.players.map((p) => ({ ...p })),
        },
        you: { ...player },
        version: record.version,
        token: record.tokens.get(player.id) ?? "",
        serverTime: Date.now(),
        gameId: record.gameId,
        settings: { ...record.settings },
        drawSettings: {
          ...record.drawSettings,
          customWords: [...record.drawSettings.customWords],
        },
        game: record.game?.viewFor(player.id) ?? null,
        uno: record.uno?.viewFor(player.id) ?? null,
        color: record.color?.viewFor(player.id) ?? null,
        draw: record.draw?.viewFor(player.id) ?? null,
        party: record.party?.viewFor(player.id) ?? null,
      },
    };
  }

  private broadcast(code: string): void {
    const record = this.rooms.get(code);
    if (!record) return;

    for (const conn of this.conns.values()) {
      if (conn.roomCode !== code || !conn.playerId) continue;
      const player = record.room.players.find((p) => p.id === conn.playerId);
      if (!player) continue;
      this.send(conn, this.stateFor(record, player));
    }
  }

  private broadcastRaw(code: string, message: ServerMessage): void {
    for (const conn of this.conns.values()) {
      if (conn.roomCode !== code) continue;
      this.send(conn, message);
    }
  }

  private send(conn: Conn, message: ServerMessage): void {
    if (conn.ws.readyState !== 1) return;
    try {
      conn.ws.send(JSON.stringify(message));
    } catch {
      /* ignore */
    }
  }

  private replyError(conn: Conn, code: ErrorCode, message: string): void {
    this.send(conn, { v: 1, type: "error", data: { code, message } });
  }

  private fail(conn: Conn, code: ErrorCode, message: string): void {
    this.send(conn, { v: 1, type: "error", data: { code, message, fatal: true } });
    try {
      conn.ws.close(4000, code);
    } catch {
      /* ignore */
    }
  }

  private joinBlocked(ip: string): boolean {
    if (!ip) return false;
    const entry = this.joinFailures.get(ip);
    return entry != null && Date.now() <= entry.resetAt && entry.count >= JOIN_FAILURES_PER_MIN;
  }

  private recordJoinFailure(ip: string): void {
    if (!ip) return;
    const now = Date.now();
    const entry = this.joinFailures.get(ip);
    if (entry == null || now > entry.resetAt) {
      this.joinFailures.set(ip, { count: 1, resetAt: now + 60_000 });
      return;
    }
    entry.count += 1;
  }

  private joinErrorMessage(code: string): string {
    switch (code) {
      case "ROOM_NOT_FOUND":
        return "房间不存在，或已经结束";
      case "ROOM_FULL":
        return "房间人满了";
      case "NAME_TAKEN":
        return "这个昵称已经有人用了";
      case "BAD_TOKEN":
        return "身份已失效，请重新加入";
      case "BAD_PHASE":
        return "游戏已经开始，暂时不能加入";
      default:
        return "加入失败";
    }
  }
}
