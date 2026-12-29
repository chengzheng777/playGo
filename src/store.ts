import { useSyncExternalStore } from "react";
import { defaultAvatar } from "../shared/avatars";
import type {
  Avatar,
  CameraDescription,
  ChatMessage,
  ClientMessage,
  ColorView,
  DrawPoint,
  DrawSettings,
  DrawView,
  ErrorCode,
  GameAction,
  PartyGameView,
  Player,
  Room,
  ServerMessage,
  UnoView,
  YiyuSettings,
  YiyuView,
} from "../shared/protocol";
import { DEFAULT_DRAW_SETTINGS, DEFAULT_SETTINGS } from "../shared/protocol";
import { emitCameraEvent } from "./lib/camera-link";
import { lobbyMotion } from "./lib/lobby-motion";

const NAME_KEY = "playgo:name";
const TOKEN_PREFIX = "playgo:token:";
const SCREEN_TOKEN_PREFIX = "playgo:screen-token:";
const MAX_CHAT_HISTORY = 100;

export type View = "home" | "join" | "lobby" | "screen";
export type ConnState = "idle" | "connecting" | "open" | "reconnecting" | "closed";

/** 本机用户资料，存在 localStorage，第一次打开时创建 */
export interface Profile {
  name: string;
  avatar: Avatar;
}

/** 大屏收到的实时笔迹增量 */
export type DrawEvent =
  | {
      seq: number;
      kind: "delta";
      strokeId: string;
      points: DrawPoint[];
      color: string;
      width: number;
      start: boolean;
    }
  | { seq: number; kind: "clear" };

/** 键盘天空：10Hz 位置帧（公开信息，只用于展示） */
export interface SkiesFrameState {
  seq: number;
  round: number;
  players: { id: string; s: number; x: number; y: number; finished: boolean }[];
}

export interface AppState {
  view: View;
  joinCode: string;
  conn: ConnState;
  room: Room | null;
  you: Player | null;
  version: number;
  chat: ChatMessage[];
  error: string | null;
  busy: boolean;
  nickname: string;
  profile: Profile | null;
  gameId: string | null;
  settings: YiyuSettings;
  drawSettings: DrawSettings;
  game: YiyuView | null;
  uno: UnoView | null;
  color: ColorView | null;
  draw: DrawView | null;
  party: PartyGameView | null;
  drawEvent: DrawEvent | null;
  skiesFrame: SkiesFrameState | null;
  /** 服务端时间 - 本地时间，用于倒计时校准 */
  serverOffset: number;
}

function readName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function readProfile(): Profile | null {
  try {
    const raw = localStorage.getItem("playgo:profile");
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Profile>;
      if (parsed.name && parsed.avatar?.text && parsed.avatar?.color) {
        return { name: parsed.name, avatar: parsed.avatar };
      }
    }
  } catch {
    /* ignore */
  }
  const legacy = readName();
  return legacy ? { name: legacy, avatar: defaultAvatar(legacy) } : null;
}

function readToken(code: string): string | null {
  try {
    return localStorage.getItem(TOKEN_PREFIX + code);
  } catch {
    return null;
  }
}

function readScreenToken(code: string): string | null {
  try {
    return localStorage.getItem(SCREEN_TOKEN_PREFIX + code);
  } catch {
    return null;
  }
}

function readRoute(): { view: View; code: string } {
  const match = /^\/([jsr])\/([A-Za-z0-9]{4})$/.exec(location.pathname);
  if (!match) return { view: "home", code: "" };
  const view: View = match[1] === "j" ? "join" : match[1] === "s" ? "screen" : "lobby";
  return { view, code: match[2]?.toUpperCase() };
}

class Store {
  private state: AppState;
  private readonly listeners = new Set<() => void>();

  private socket: WebSocket | null = null;
  private queue: ClientMessage[] = [];
  private session: { code: string; token: string } | null = null;
  private attempts = 0;
  private reconnectTimer: number | undefined;
  private closedByUs = false;
  /** 大屏摄像头弹窗是否要观看；重连后收到 room.state 再补发 camera.watch。 */
  private cameraWatchWanted = false;
  private cameraWatchSent = false;

  constructor() {
    const route = readRoute();
    const profile = readProfile();
    const nickname = profile?.name ?? readName();
    const base: AppState = {
      view: "home",
      joinCode: route.code,
      conn: "idle",
      room: null,
      you: null,
      version: 0,
      chat: [],
      error: null,
      busy: false,
      nickname,
      profile,
      gameId: null,
      settings: { ...DEFAULT_SETTINGS },
      drawSettings: { ...DEFAULT_DRAW_SETTINGS },
      game: null,
      uno: null,
      color: null,
      draw: null,
      party: null,
      drawEvent: null,
      skiesFrame: null,
      serverOffset: 0,
    };

    if (route.view === "join") {
      const token = readToken(route.code);
      if (token) {
        // 已经入过座：刷新/回链时直接重连，不再经过入座场景
        this.session = { code: route.code, token };
        this.state = { ...base, view: "lobby", conn: "connecting", joinCode: route.code };
        history.replaceState(null, "", `/r/${route.code}`);
        queueMicrotask(() => this.openSocket(true));
      } else {
        this.state = { ...base, view: "join" };
      }
    } else if (route.view === "lobby") {
      const token = readToken(route.code);
      if (token) {
        this.session = { code: route.code, token };
        this.state = { ...base, view: "lobby", conn: "connecting" };
        queueMicrotask(() => this.openSocket(true));
      } else {
        this.state = { ...base, view: "join" };
      }
    } else if (route.view === "screen") {
      const token = readScreenToken(route.code);
      if (token) {
        this.session = { code: route.code, token };
        this.state = { ...base, view: "screen", conn: "connecting" };
        queueMicrotask(() => this.openSocket(true));
      } else {
        this.state = { ...base, view: "screen", conn: "connecting", busy: true };
        queueMicrotask(() => this.joinAsScreen(route.code));
      }
    } else {
      this.state = base;
    }

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && !this.socket && this.session) {
        this.openSocket(true);
      }
    });

    // 页面加载时先核对服务端版本，避免旧标签页带着过时代码去建房/加入
    void this.syncBuild();
  }

  private async syncBuild(): Promise<void> {
    try {
      const response = await fetch("/api/health", { cache: "no-store" });
      const data = (await response.json()) as { buildId?: string };
      if (!data.buildId) return;
      const previous = sessionStorage.getItem("playgo:build");
      sessionStorage.setItem("playgo:build", data.buildId);
      if (previous && previous !== data.buildId) {
        location.reload();
      }
    } catch {
      /* 服务还没起来时忽略 */
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): AppState => this.state;

  readonly clearError = (): void => {
    if (this.state.error !== null) this.set({ error: null });
  };

  createRoom(name: string, gameId?: string): void {
    const trimmed = name.trim();
    if (!trimmed || this.state.busy) return;
    this.rememberName(trimmed);
    this.closedByUs = false;
    this.set({ busy: true, error: null });
    this.send({
      v: 1,
      type: "room.create",
      data: {
        name: trimmed,
        role: "screen",
        gameId,
        avatar: this.state.profile?.avatar,
      },
    });
    this.openSocket(false);
  }

  /** 大厅点「加入」：先进入像素房间预览，不立即占座 */
  openJoinScene(code: string): void {
    const roomCode = code.trim().toUpperCase();
    if (!roomCode) return;

    // 本机已有这个房间的身份：直接重连，避免重名入座
    const token = readToken(roomCode);
    if (token) {
      this.closedByUs = false;
      this.session = { code: roomCode, token };
      this.set({ view: "lobby", joinCode: roomCode, conn: "connecting", busy: true, error: null });
      history.replaceState(null, "", `/r/${roomCode}`);
      this.openSocket(true);
      return;
    }

    this.set({
      view: "join",
      joinCode: roomCode,
      room: null,
      you: null,
      conn: "idle",
      busy: false,
      error: null,
      gameId: null,
      settings: { ...DEFAULT_SETTINGS },
      drawSettings: { ...DEFAULT_DRAW_SETTINGS },
      game: null,
      uno: null,
      color: null,
      draw: null,
      party: null,
      drawEvent: null,
    });
    history.replaceState(null, "", `/j/${roomCode}`);
  }

  joinRoom(code: string, name: string, options: { seat?: number; ready?: boolean } = {}): void {
    const trimmed = name.trim();
    const roomCode = code.trim().toUpperCase();
    if (!trimmed || !roomCode || this.state.busy) return;
    this.rememberName(trimmed);
    this.closedByUs = false;
    this.set({ busy: true, error: null, joinCode: roomCode });
    this.send({
      v: 1,
      type: "room.join",
      data: {
        code: roomCode,
        name: trimmed,
        role: "player",
        avatar: this.state.profile?.avatar,
        seat: options.seat,
        ready: options.ready,
      },
    });
    this.openSocket(false);
  }

  /** 观战大屏：不需要本机资料，用独立 spectator 身份加入 */
  joinAsScreen(code: string): void {
    this.closedByUs = false;
    this.set({
      view: "screen",
      joinCode: code,
      conn: "connecting",
      busy: true,
      error: null,
    });
    this.send({
      v: 1,
      type: "room.join",
      data: {
        code,
        name: "大屏",
        role: "spectator",
        avatar: { text: "📺", color: "#38bdf8" },
      },
    });
    this.openSocket(false);
  }

  /** 大屏摄像头弹窗打开/关闭时调用；重连时等 room.state 回来再补发。 */
  watchCamera(active: boolean): void {
    this.cameraWatchWanted = active;
    this.cameraWatchSent = false;
    if (this.socket?.readyState === WebSocket.OPEN && this.state.room && this.state.you) {
      this.send({ v: 1, type: "camera.watch", data: { active } });
      this.cameraWatchSent = active;
    }
  }

  /** 大屏端发送 WebRTC answer；断线时直接丢弃，不缓存旧 SDP。 */
  sendCameraSignal(description: CameraDescription): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.send({ v: 1, type: "camera.signal", data: { description } });
  }

  /** 大厅像素房里移动；位置只是装饰，服务端会做边界校验 */
  movePlayer(x: number, z: number, facing: number): void {
    const { room, you } = this.state;
    if (!room || !you || room.phase !== "lobby") return;
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(facing)) return;
    this.send({
      v: 1,
      type: "player.move",
      data: {
        x: Math.min(5.2, Math.max(-5.2, x)),
        z: Math.min(4.2, Math.max(-4.2, z)),
        facing: Math.atan2(Math.sin(facing), Math.cos(facing)),
      },
    });
  }

  toggleReady(): void {
    const you = this.state.you;
    if (!you) return;
    this.send({ v: 1, type: "player.ready", data: { ready: !you.ready } });
  }

  /** 房主切换是否也参赛（仅大厅；由服务端校验） */
  setHostPlays(enabled: boolean): void {
    const { room, you } = this.state;
    if (!room || !you || room.hostId !== you.id) return;
    this.send({ v: 1, type: "room.hostplays", data: { enabled } });
  }

  /** 房主移出单个玩家（仅大厅生效） */
  kickPlayer(playerId: string): void {
    const { room, you } = this.state;
    if (!room || !you || room.hostId !== you.id) return;
    if (playerId === room.hostId || playerId === you.id) return;
    this.send({ v: 1, type: "player.kick", data: { playerId } });
  }

  /** 房主一键移出所有未准备的非房主玩家（仅大厅生效） */
  kickUnready(): void {
    const { room, you } = this.state;
    if (!room || !you || room.hostId !== you.id) return;
    for (const player of room.players) {
      if (player.id === room.hostId || player.role !== "player" || player.ready) continue;
      this.send({ v: 1, type: "player.kick", data: { playerId: player.id } });
    }
  }

  /** 保存本机用户资料；在房间里则同步给其他人 */
  saveProfile(profile: Profile): void {
    const clean: Profile = {
      name: profile.name.trim().slice(0, 16),
      avatar: profile.avatar,
    };
    if (!clean.name) return;

    this.set({ profile: clean, nickname: clean.name });
    try {
      localStorage.setItem("playgo:profile", JSON.stringify(clean));
      localStorage.setItem(NAME_KEY, clean.name);
    } catch {
      /* ignore */
    }

    if (this.state.you) {
      this.send({ v: 1, type: "player.update", data: { name: clean.name, avatar: clean.avatar } });
    }
  }

  sendChat(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.send({ v: 1, type: "chat.send", data: { text: trimmed } });
  }

  selectGame(gameId: string): void {
    this.send({ v: 1, type: "game.select", data: { gameId } });
  }

  updateSettings(settings: YiyuSettings): void {
    this.send({ v: 1, type: "game.settings", data: { settings } });
  }

  updateDrawSettings(settings: DrawSettings): void {
    this.send({ v: 1, type: "game.settings", data: { draw: settings } });
  }

  startGame(): void {
    this.send({ v: 1, type: "game.start", data: {} });
  }

  gameAction(action: GameAction): void {
    this.send({ v: 1, type: "game.action", data: { action } });
  }

  backToLobby(): void {
    this.send({ v: 1, type: "game.back", data: {} });
  }

  /** 键盘天空：10Hz 进度上报（只用于大屏展示，不参与判定） */
  skiesProgress(data: {
    round: number;
    seq: number;
    s: number;
    x: number;
    y: number;
    finished: boolean;
  }): void {
    this.send({ v: 1, type: "skies.progress", data });
  }

  leave(): void {
    this.closedByUs = true;
    this.send({ v: 1, type: "room.leave", data: {} });
    this.socket?.close();
    this.socket = null;

    if (this.session) {
      try {
        const prefix = this.state.view === "screen" ? SCREEN_TOKEN_PREFIX : TOKEN_PREFIX;
        localStorage.removeItem(prefix + this.session.code);
      } catch {
        /* ignore */
      }
    }
    this.session = null;
    this.queue = [];
    this.attempts = 0;
    window.clearTimeout(this.reconnectTimer);
    lobbyMotion.clear();

    this.set({
      view: "home",
      room: null,
      you: null,
      chat: [],
      conn: "idle",
      busy: false,
      error: null,
      joinCode: "",
      gameId: null,
      settings: { ...DEFAULT_SETTINGS },
      drawSettings: { ...DEFAULT_DRAW_SETTINGS },
      game: null,
      uno: null,
      color: null,
      draw: null,
      party: null,
      drawEvent: null,
    });
    history.replaceState(null, "", "/");
  }

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private rememberName(name: string): void {
    this.set({ nickname: name });
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      /* ignore */
    }
  }

  private applySession(code: string, token: string): void {
    if (!token) return;
    this.session = { code, token };
    try {
      const prefix = this.state.view === "screen" ? SCREEN_TOKEN_PREFIX : TOKEN_PREFIX;
      localStorage.setItem(prefix + code, token);
    } catch {
      /* ignore */
    }
  }

  private openSocket(resume: boolean): void {
    if (this.socket && (this.socket.readyState === 0 || this.socket.readyState === 1)) return;

    const scheme = location.protocol === "https:" ? "wss" : "ws";
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${scheme}://${location.host}/ws`);
    } catch {
      this.set({ conn: "closed", busy: false, error: "无法建立连接" });
      return;
    }

    this.socket = socket;
    this.set({ conn: resume ? "reconnecting" : "connecting" });

    socket.onopen = () => {
      this.attempts = 0;
      this.cameraWatchSent = false;
      this.set({ conn: "open" });
      this.flush();
      if (resume) this.resumeSession();
    };

    socket.onmessage = (event) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      this.onMessage(message);
    };

    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.cameraWatchSent = false;
      this.onSocketClosed();
    };

    socket.onerror = () => {
      /* close 事件会跟着来，统一在那里处理 */
    };
  }

  private resumeSession(): void {
    if (!this.session) return;
    this.send({
      v: 1,
      type: "room.join",
      data: { code: this.session.code, token: this.session.token },
    });
  }

  private onSocketClosed(): void {
    if (this.closedByUs) {
      this.set({ conn: "closed" });
      return;
    }
    if (this.session) {
      this.scheduleReconnect();
      return;
    }
    // 保留已经提示的错误（例如被房主移出房间），不要在连接关闭时立刻清掉
    this.set({
      conn: "closed",
      busy: false,
      error: this.state.error ?? (this.state.busy ? "连不上本地服务，确认服务已经启动" : null),
    });
  }

  private scheduleReconnect(): void {
    if (this.attempts >= 12) {
      this.set({ conn: "closed", error: "连接已断开，请刷新页面重试" });
      return;
    }
    const delay = Math.min(10_000, 400 * 2 ** this.attempts);
    this.attempts += 1;
    this.set({ conn: "reconnecting" });
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = window.setTimeout(() => this.openSocket(true), delay);
  }

  private send(message: ClientMessage): void {
    const payload = JSON.stringify({ ...message, v: 1, ts: Date.now() });
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(payload);
    } else {
      this.queue.push(message);
    }
  }

  private flush(): void {
    const pending = this.queue;
    this.queue = [];
    for (const message of pending) this.send(message);
  }

  private onMessage(message: ServerMessage): void {
    switch (message.type) {
      case "welcome": {
        this.checkBuild(message.data.buildId);
        return;
      }
      case "pong":
      case "ack":
        return;

      case "room.created": {
        const { room, you, token } = message.data;
        this.applySession(room.code, token);
        lobbyMotion.seed(room.players);
        this.set({
          view: "lobby",
          room,
          you,
          version: 1,
          busy: false,
          conn: "open",
          error: null,
          gameId: null,
          settings: { ...DEFAULT_SETTINGS },
          drawSettings: { ...DEFAULT_DRAW_SETTINGS },
          game: null,
          uno: null,
          color: null,
          draw: null,
          party: null,
          drawEvent: null,
        });
        history.replaceState(null, "", `/r/${room.code}`);
        return;
      }

      case "room.state": {
        const {
          room,
          you,
          version,
          token,
          gameId,
          settings,
          drawSettings,
          game,
          uno,
          color,
          draw,
          party,
          serverTime,
        } = message.data;
        this.applySession(room.code, token);
        lobbyMotion.seed(room.players);
        const isScreenView = this.state.view === "screen";
        const wasLobby = this.state.view === "lobby";
        this.set({
          view: isScreenView ? "screen" : "lobby",
          room,
          you,
          version,
          busy: false,
          conn: "open",
          gameId,
          settings,
          drawSettings,
          game,
          uno,
          color,
          draw,
          party,
          drawEvent: null,
          serverOffset: serverTime - Date.now(),
        });
        if (!wasLobby && !isScreenView) history.replaceState(null, "", `/r/${room.code}`);
        if (this.cameraWatchWanted && !this.cameraWatchSent) {
          this.send({ v: 1, type: "camera.watch", data: { active: true } });
          this.cameraWatchSent = true;
        }
        return;
      }

      case "chat.message": {
        this.set({ chat: [...this.state.chat, message.data].slice(-MAX_CHAT_HISTORY) });
        return;
      }

      case "player.moved": {
        lobbyMotion.set(message.data.playerId, {
          x: message.data.x,
          z: message.data.z,
          facing: message.data.facing,
        });
        return;
      }

      case "draw.delta": {
        const seq = (this.state.drawEvent?.seq ?? 0) + 1;
        this.set({ drawEvent: { seq, kind: "delta", ...message.data } });
        return;
      }

      case "draw.clear": {
        const seq = (this.state.drawEvent?.seq ?? 0) + 1;
        this.set({ drawEvent: { seq, kind: "clear" } });
        return;
      }

      case "skies.frame": {
        const seq = (this.state.skiesFrame?.seq ?? 0) + 1;
        this.set({
          skiesFrame: { seq, round: message.data.round, players: message.data.players },
        });
        return;
      }

      case "camera.peer": {
        emitCameraEvent({ type: "peer", connected: message.data.connected });
        return;
      }

      case "camera.signal": {
        emitCameraEvent({ type: "signal", description: message.data.description });
        return;
      }

      case "error": {
        this.onError(message.data.code, message.data.message);
        return;
      }
    }
  }

  /** 服务端重启后，旧页面里的代码可能已经过期，整页刷新拿新版本 */
  private checkBuild(buildId: string): void {
    try {
      const previous = sessionStorage.getItem("playgo:build");
      sessionStorage.setItem("playgo:build", buildId);
      if (previous && previous !== buildId) {
        location.reload();
      }
    } catch {
      /* ignore */
    }
  }

  private onError(code: ErrorCode, text: string): void {
    // 大屏的旧 token 失效：清掉后重新以 spectator 加入，不把用户丢回首页
    if (code === "BAD_TOKEN" && this.state.view === "screen") {
      if (this.session) {
        try {
          localStorage.removeItem(SCREEN_TOKEN_PREFIX + this.session.code);
        } catch {
          /* ignore */
        }
      }
      this.session = null;
      this.joinAsScreen(this.state.joinCode);
      return;
    }

    const sessionGone = code === "ROOM_NOT_FOUND" || code === "BAD_TOKEN" || code === "KICKED";
    if (sessionGone) {
      // 房间已结束 / 身份失效 / 被移出：清掉本机 token，避免下次自动重连又失败
      const codeToForget = this.session?.code ?? this.state.joinCode;
      if (codeToForget) {
        try {
          localStorage.removeItem(TOKEN_PREFIX + codeToForget);
          localStorage.removeItem(SCREEN_TOKEN_PREFIX + codeToForget);
        } catch {
          /* ignore */
        }
      }
      lobbyMotion.clear();
    }

    if (sessionGone && this.state.view === "screen") {
      this.session = null;
      this.queue = [];
      this.set({
        room: null,
        you: null,
        chat: [],
        busy: false,
        conn: "closed",
        error: text,
        gameId: null,
        settings: { ...DEFAULT_SETTINGS },
        drawSettings: { ...DEFAULT_DRAW_SETTINGS },
        game: null,
        uno: null,
        color: null,
        draw: null,
        party: null,
        drawEvent: null,
      });
      return;
    }

    if (sessionGone && this.state.view === "lobby") {
      this.session = null;
      this.queue = [];
      this.set({
        view: "home",
        room: null,
        you: null,
        chat: [],
        busy: false,
        conn: "closed",
        error: code === "KICKED" ? text : `${text}，请重新创建房间`,
        gameId: null,
        settings: { ...DEFAULT_SETTINGS },
        drawSettings: { ...DEFAULT_DRAW_SETTINGS },
        game: null,
        uno: null,
        color: null,
        draw: null,
        party: null,
        drawEvent: null,
      });
      history.replaceState(null, "", "/");
      return;
    }

    if (sessionGone) {
      this.session = null;
    }
    this.set({ busy: false, error: text });
  }
}

export const store = new Store();

export function useAppState(): AppState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
