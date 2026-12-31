/**
 * 前后端共享的协议常量与类型。
 * 不依赖任何运行时，浏览器与 Node 均可导入。
 */

export const PROTOCOL_VERSION = 1;

export const MAX_PLAYERS = 12;
export const MAX_NAME_LEN = 16;
export const MAX_CHAT_LEN = 200;
/** 你画我猜自定义词库上限 */
export const MAX_DRAW_WORDS = 200;
export const MAX_DRAW_WORD_LEN = 20;

/** 去掉了 0 O 1 I，避免手输与念读混淆 */
export const ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const ROOM_CODE_LEN = 4;

export type Role = "screen" | "player" | "spectator";
export type Phase = "lobby" | "playing" | "ended";

export interface Avatar {
  /** 1–2 个字符，或一个 emoji */
  text: string;
  /** #rrggbb */
  color: string;
}

export interface Player {
  id: string;
  name: string;
  avatar: Avatar;
  role: Role;
  seat: number;
  ready: boolean;
  connected: boolean;
  joinedAt: number;
  /** 大厅像素房里的位置；没走动过时为空，客户端按座位给默认站位 */
  x?: number;
  z?: number;
  /** 朝向弧度；服务端归一化到 [-π, π] */
  facing?: number;
}

export interface Room {
  code: string;
  hostId: string;
  phase: Phase;
  players: Player[];
  createdAt: number;
  maxPlayers: number;
  /** 房主是否也作为玩家参赛；false 时房主页面就是大屏 */
  hostPlays: boolean;
}

/** 大厅房间列表里的一条，不含玩家隐私字段 */
export interface RoomSummary {
  code: string;
  hostName: string;
  gameId: string | null;
  players: number;
  online: number;
  capacity: number;
  phase: Phase;
  createdAt: number;
}

/**
 * 入座页看到的公开座位，只用于画面。
 * 不含玩家 id、token、准备状态和游戏私密数据。
 */
export interface RoomSeatView {
  seat: number;
  role: Role;
  name: string;
  avatar: Avatar;
  connected: boolean;
  /** 仅大厅像素房使用：客户端拼的座位视图会带 id/准备/位置 */
  id?: string;
  ready?: boolean;
  x?: number;
  z?: number;
  facing?: number;
}

/** GET /api/rooms/:code 的公开房态；seats 下标即座位号，空位为 null */
export interface RoomPreview {
  code: string;
  phase: Phase;
  maxPlayers: number;
  hostPlays: boolean;
  /** 房主所在座位；-1 表示房主不在桌上（例如刚被提升为大屏） */
  hostSeat: number;
  host: { name: string; avatar: Avatar };
  gameId: string | null;
  seats: (RoomSeatView | null)[];
}

export interface ChatMessage {
  id: string;
  from: string;
  name: string;
  text: string;
  ts: number;
}

export interface RoomStatePayload {
  room: Room;
  you: Player;
  version: number;
  token: string;
  serverTime: number;
  gameId: string | null;
  settings: YiyuSettings;
  drawSettings: DrawSettings;
  game: YiyuView | null;
  uno: UnoView | null;
  color: ColorView | null;
  draw: DrawView | null;
  /** 新一批聚会游戏只占这一个字段，具体看 gameId */
  party: PartyGameView | null;
}

/** 房主可改的规则，开局时生效 */
export interface YiyuSettings {
  /** 先到多少分获胜 */
  targetScore: number;
  /** 每回合多少秒 */
  roundSeconds: number;
}

export const DEFAULT_SETTINGS: YiyuSettings = { targetScore: 8, roundSeconds: 60 };

/** 你画我猜的房间规则 */
export interface DrawSettings {
  /** 每人画几轮 */
  roundsPerPlayer: number;
  /** 每轮多少秒 */
  roundSeconds: number;
  /** 房主添加的词语，追加到内置词库；空数组表示只用内置词库 */
  customWords: string[];
}

export const DEFAULT_DRAW_SETTINGS: DrawSettings = {
  roundsPerPlayer: 1,
  roundSeconds: 80,
  customWords: [],
};

/** 客户端改规则时可以只带轮数/时长，自定义词保持不变 */
export type DrawSettingsPatch = Omit<DrawSettings, "customWords"> & {
  customWords?: string[];
};

export type YiyuMode = "talk" | "act" | "lip" | "rush" | "draw";
export type YiyuTeamId = "A" | "B";
export type YiyuPhase = "turn" | "reveal" | "ended";
export type YiyuResult = "correct" | "skip" | "timeout";

export interface YiyuMember {
  id: string;
  name: string;
  avatar: Avatar;
  connected: boolean;
}

export interface YiyuTeam {
  id: YiyuTeamId;
  name: string;
  score: number;
  members: YiyuMember[];
}

export interface YiyuGuess {
  playerId: string;
  name: string;
  text: string;
  ok: boolean;
}

export interface YiyuTurn {
  teamId: YiyuTeamId;
  describerId: string;
  describerName: string;
  mode: YiyuMode;
  /** 服务端时间戳，客户端用 serverTime 校准 */
  deadline: number;
  /** 只有描述者与揭晓之后才有值 */
  word?: string;
  guesses: YiyuGuess[];
  /** 仅绘画模式有：当前回合的全量笔迹 */
  strokes?: DrawStroke[];
  result?: YiyuResult;
  winnerName?: string;
}

export interface YiyuEvent {
  id: number;
  kind: "turn" | "correct" | "skip" | "timeout" | "win";
  text: string;
}

export interface YiyuView {
  gameId: "yiyu";
  phase: YiyuPhase;
  round: number;
  targetScore: number;
  roundSeconds: number;
  teams: YiyuTeam[];
  turn: YiyuTurn | null;
  winnerTeam?: YiyuTeamId;
  lastEvent: YiyuEvent | null;
}

export type YiyuAction =
  | { type: "correct" }
  | { type: "skip" }
  | { type: "guess"; text: string }
  | Extract<DrawAction, { type: "stroke" }>
  | { type: "clear" };

export type UnoColor = "red" | "yellow" | "green" | "blue";
export type UnoCardColor = UnoColor | "wild";
export type UnoKind = "number" | "skip" | "reverse" | "draw2" | "wild" | "wild4";

export interface UnoCard {
  id: string;
  color: UnoCardColor;
  kind: UnoKind;
  value?: number;
}

export interface UnoPlayerView {
  id: string;
  name: string;
  avatar: Avatar;
  handCount: number;
  connected: boolean;
}

export interface UnoView {
  gameId: "uno";
  phase: "turn" | "ended";
  players: UnoPlayerView[];
  turnPlayerId: string;
  direction: 1 | -1;
  currentColor: UnoColor;
  discardTop: UnoCard;
  drawCount: number;
  hand: UnoCard[];
  playableIds: string[];
  mustDraw: boolean;
  winnerId?: string;
  lastEvent: { id: number; text: string } | null;
}

export type UnoAction =
  | { type: "play"; cardId: string; color?: UnoColor }
  | { type: "draw" }
  | { type: "pass" };

export interface DrawPoint {
  x: number;
  y: number;
}

export interface DrawStroke {
  id: string;
  color: string;
  width: number;
  points: DrawPoint[];
}

export interface DrawPlayerView {
  id: string;
  name: string;
  avatar: Avatar;
  score: number;
  /** 累计猜词用时（毫秒），同分时用时少的获胜 */
  timeMs: number;
  connected: boolean;
  isDrawer: boolean;
}

export interface DrawGuessView {
  name: string;
  text: string;
  ok: boolean;
  /** 答对时本轮获得的分数；答错没有 */
  points?: number;
}

export interface DrawGuesserView {
  playerId: string;
  name: string;
  /** 本轮猜对获得的分数 */
  points: number;
}

export interface DrawResultView {
  word: string;
  /** 本轮按猜对顺序排列的猜词者 */
  guessers: DrawGuesserView[];
  /** 本轮所有猜词者都答对了 */
  allCorrect: boolean;
  /** 画手本轮得分（每有一人猜对 +1；全员猜对为 0） */
  drawerPoints: number;
}

export interface DrawView {
  gameId: "draw";
  phase: "draw" | "reveal" | "ended";
  round: number;
  totalRounds: number;
  drawerId: string;
  drawerName: string;
  deadline: number;
  word?: string;
  scores: DrawPlayerView[];
  strokes: DrawStroke[];
  guesses: DrawGuessView[];
  /** 本轮需要猜对的总人数（画手以外） */
  guesserCount: number;
  /** 本轮已猜对的玩家，按猜对顺序 */
  correctGuessers: DrawGuesserView[];
  result?: DrawResultView;
  lastEvent: { id: number; text: string } | null;
}

export type DrawAction =
  | {
      type: "stroke";
      strokeId: string;
      points: DrawPoint[];
      color: string;
      width: number;
      start: boolean;
    }
  | { type: "clear" };

export interface ColorTarget {
  hex: string;
  name: string;
}

export interface ColorPlayerView {
  id: string;
  name: string;
  avatar: Avatar;
  submitted: boolean;
  score: number;
  connected: boolean;
}

export interface ColorResultView {
  playerId: string;
  name: string;
  rgb: { r: number; g: number; b: number };
  distance: number;
  points: number;
  photo?: string;
}

export interface ColorView {
  gameId: "color";
  phase: "shoot" | "reveal" | "ended";
  round: number;
  totalRounds: number;
  target: ColorTarget;
  deadline: number;
  players: ColorPlayerView[];
  results: ColorResultView[];
  winnerId?: string;
  lastEvent: { id: number; text: string } | null;
}

export type ColorAction = {
  type: "shoot";
  rgb: { r: number; g: number; b: number };
  photo: string;
};

export type GameAction = YiyuAction | UnoAction | ColorAction | DrawAction | PartyGameAction;

/* ------------------------------------------------------------------ *
 * 新一批聚会游戏（party games）
 * 共用一份通用视图/动作协议：房间状态里只放一个 party 字段，
 * 由 gameId 区分具体游戏，避免给每个游戏都加一个顶层字段。
 * ------------------------------------------------------------------ */

export type PartyGameId =
  | "relay"
  | "most-likely"
  | "undercover"
  | "two-truths"
  | "sync-tap"
  | "defuse"
  | "lockpick"
  | "werewolf"
  | "skies";

/** 合作局用 result，对抗局用 winnerIds；全队胜利时 winnerIds 是全部参赛者 */
export interface GameOutcome {
  result: "win" | "lose" | "draw";
  winnerIds: string[];
}

export interface PartyPlayerView {
  id: string;
  name: string;
  avatar: Avatar;
  connected: boolean;
}

/* ---------- 015 谁最可能 ---------- */

export type MostLikelyPhase = "question" | "vote" | "reveal" | "ended";

export interface MostLikelyScore {
  playerId: string;
  score: number;
}

export interface MostLikelyTally {
  playerId: string;
  votes: number;
}

export interface MostLikelyView {
  gameId: "most-likely";
  phase: MostLikelyPhase;
  roundIndex: number;
  totalRounds: number;
  question: string;
  deadline: number;
  players: PartyPlayerView[];
  votedIds: string[];
  tally: MostLikelyTally[];
  scores: MostLikelyScore[];
  outcome?: GameOutcome;
}

export type MostLikelyAction = { type: "vote"; targetId: string | null };

/* ---------- 014 传画接龙 ---------- */

export type RelayPhase = "write" | "step" | "reveal" | "vote" | "ended";

export interface RelayNode {
  kind: "word" | "draw" | "guess";
  ownerId: string;
  text?: string;
  strokes?: DrawStroke[];
  /** 超时或掉线时占位，链继续 */
  timeout?: boolean;
}

export interface RelayChain {
  id: string;
  /** 链条起点玩家，投票时按它计票 */
  ownerId: string;
  nodes: RelayNode[];
}

export interface RelayPrompt {
  kind: "word" | "draw";
  text?: string;
  strokes?: DrawStroke[];
}

export interface RelayView {
  gameId: "relay";
  phase: RelayPhase;
  stepIndex: number;
  totalSteps: number;
  task: "draw" | "guess" | null;
  prompt: RelayPrompt | null;
  deadline: number;
  players: PartyPlayerView[];
  submittedIds: string[];
  reveal: RelayChain | null;
  /** 揭晓之后所有链都公开：投票页要能看到每条链 */
  chains?: RelayChain[];
  revealIndex: number;
  chainCount: number;
  votedIds: string[];
  voteTally: { chainId: string; votes: number }[];
  outcome?: GameOutcome;
}

export type RelayAction =
  | { type: "word"; text: string }
  | {
      type: "stroke";
      strokeId: string;
      points: DrawPoint[];
      color: string;
      width: number;
      start: boolean;
    }
  | { type: "guess"; text: string }
  | { type: "submit" }
  | { type: "vote"; chainId: string };

/* ---------- 016 谁是卧底 ---------- */

export type UndercoverPhase = "word" | "describe" | "vote" | "runoff" | "tally" | "ended";
export type UndercoverRole = "civilian" | "undercover";

export interface UndercoverPlayerView extends PartyPlayerView {
  alive: boolean;
  /** 出局或结算后才下发 */
  role?: UndercoverRole;
  word?: string;
}

export interface UndercoverView {
  gameId: "undercover";
  phase: UndercoverPhase;
  round: number;
  speakerId: string | null;
  deadline: number;
  players: UndercoverPlayerView[];
  /** 只发给本人 */
  myWord?: string;
  votedIds: string[];
  tally: { playerId: string; votes: number }[];
  /** 平票加投时，只有这些人可以被投 */
  runoffIds?: string[];
  eliminated: {
    playerId: string;
    name: string;
    role: UndercoverRole;
    word: string;
  } | null;
  outcome?: GameOutcome;
}

export type UndercoverAction = { type: "vote"; targetId: string | null } | { type: "next" };

/* ---------- 017 两真一假 ---------- */

export type TwoTruthsPhase = "write" | "vote" | "reveal" | "ended";

export interface TwoTruthsReveal {
  lieIndex: number;
  /** 三句各自得票 */
  votes: number[];
  subjectPoints: number;
  correctIds: string[];
}

export interface TwoTruthsView {
  gameId: "two-truths";
  phase: TwoTruthsPhase;
  roundIndex: number;
  subjectId: string | null;
  lines: [string, string, string] | null;
  deadline: number;
  players: PartyPlayerView[];
  submittedIds: string[];
  votedIds: string[];
  reveal: TwoTruthsReveal | null;
  scores: MostLikelyScore[];
  outcome?: GameOutcome;
}

export type TwoTruthsAction =
  | { type: "write"; lines: [string, string, string] }
  | { type: "vote"; index: number | null };

/* ---------- 018 同一秒 ---------- */

export type SyncTapPhase = "countdown" | "ready" | "window" | "result" | "ended";

export interface SyncTapPlayer {
  id: string;
  name: string;
  avatar: Avatar;
  /** 相对最早一按的毫秒数；没按为 null */
  ms: number | null;
}

export interface SyncTapView {
  gameId: "sync-tap";
  phase: SyncTapPhase;
  level: number;
  totalLevels: number;
  thresholdMs: number;
  deadline: number;
  taps: SyncTapPlayer[];
  deltaMs: number | null;
  livesLeft: number;
  lastError: "early" | "missing" | "spread" | null;
  outcome?: GameOutcome;
}

export type SyncTapAction = { type: "tap" };

/* ---------- 019 合作拆弹 ---------- */

export type DefusePhase = "playing" | "ended";
export type DefuseModuleType = "wire" | "sequence" | "code";
export type WireColor = "red" | "blue" | "yellow" | "white" | "black";
export type ButtonColor = "red" | "blue" | "yellow" | "green" | "white";

export interface DefuseWireDetail {
  wires: WireColor[];
}
export interface DefuseSequenceDetail {
  buttons: ButtonColor[];
  light: ButtonColor;
}
export interface DefuseCodeDetail {
  digits: number[];
  /** 已经拨入的位（只有持弹者能看到） */
  entered?: number[];
}

export type DefuseDetail = DefuseWireDetail | DefuseSequenceDetail | DefuseCodeDetail;

export interface DefuseModuleView {
  id: string;
  type: DefuseModuleType;
  solved: boolean;
  /** 只有持弹者能拿到实例细节 */
  detail?: DefuseDetail;
}

export interface DefuseView {
  gameId: "defuse";
  phase: DefusePhase;
  role: "holder" | "crew";
  modules: DefuseModuleView[];
  players: PartyPlayerView[];
  holderId: string;
  deadline: number;
  strikes: number;
  strikesAllowed: number;
  solvedCount: number;
  lastEvent: { id: number; text: string } | null;
  outcome?: GameOutcome;
}

export type DefuseAction =
  | { type: "cut"; wireIndex: number }
  | { type: "press"; buttonIndex: number }
  | { type: "dial"; value: number }
  | { type: "submit" };

/* ---------- 022 协作开锁 ---------- */

export interface LockpickView {
  gameId: "lockpick";
  phase: "playing" | "ended";
  stageIndex: number;
  totalStages: number;
  deadline: number;
  players: PartyPlayerView[];
  /** 只发给本人 */
  clues: string[];
  attemptsLeft: number;
  lastGuess: number[] | null;
  lastGuessOk: boolean | null;
  solvedCount: number;
  outcome?: GameOutcome;
}

export type LockpickAction = { type: "digits"; digits: number[] };

/* ---------- 021 经典狼人杀 ---------- */

export type WerewolfRole = "wolf" | "seer" | "witch" | "hunter" | "guard" | "villager";
export type WerewolfTeam = "wolf" | "good";
export type WerewolfPhase =
  | "night"
  | "dawn"
  | "hunter"
  | "lastWords"
  | "speech"
  | "vote"
  | "runoff"
  | "ended";
export type WerewolfNightStep = "guard" | "wolf" | "witch" | "seer";

export interface WerewolfPlayerView {
  id: string;
  /** 1 基编号，整局固定 */
  number: number;
  name: string;
  avatar: Avatar;
  alive: boolean;
  connected: boolean;
  /** 只有结算时才公开 */
  role?: WerewolfRole;
}

export interface WerewolfDeathView {
  playerId: string;
  number: number;
  name: string;
}

export interface WerewolfView {
  gameId: "werewolf";
  phase: WerewolfPhase;
  day: number;
  nightStep: WerewolfNightStep | null;
  deadline: number;
  players: WerewolfPlayerView[];
  myRole?: WerewolfRole;
  myTeam?: WerewolfTeam;
  teammates?: { id: string; number: number; name: string }[];
  /** 守卫：上一晚守了谁，用来避免连守 */
  guardHistory?: { lastTargetId: string | null };
  /** 女巫：剩余药量与今晚刀口（只在女巫自己的夜间步骤下发） */
  witch?: { save: number; poison: number; victimId?: string };
  seerResult?: { targetId: string; isWolf: boolean; day: number };
  deaths: WerewolfDeathView[];
  speakerId?: string;
  votedIds: string[];
  tally: { playerId: string; votes: number }[];
  runoffIds?: string[];
  reveal?: { playerId: string; number: number; role: WerewolfRole }[];
  outcome?: GameOutcome;
}

export type WerewolfAction =
  | { type: "guard"; targetId: string | null }
  | { type: "wolf-kill"; targetId: string | null }
  | { type: "witch"; action: "save" | "poison" | "none"; targetId?: string }
  | { type: "seer"; targetId: string }
  | { type: "hunter"; targetId: string | null }
  | { type: "vote"; targetId: string | null }
  | { type: "next" };

/* ---------- 026 键盘天空竞速 ---------- */

export type SkiesPhase = "countdown" | "race" | "result" | "ended";

export interface SkiesPlayerView {
  id: string;
  name: string;
  avatar: Avatar;
  connected: boolean;
  /** 本关进度 0..1，仅用于展示与排行 */
  progress: number;
  /** 本轮成绩；未完成或进行中为 null */
  time: number | null;
  /** 本轮名次；结算前为 null */
  place: number | null;
  finished: boolean;
  /** 重放校验失败：名次排在正常玩家之后 */
  invalid: boolean;
  eliminated: boolean;
  /** 累计名次分 */
  score: number;
}

export interface SkiesView {
  gameId: "skies";
  phase: SkiesPhase;
  round: number;
  totalRounds: number;
  /** 本轮关卡下标 0..14 */
  stage: number;
  stageName: string;
  stageLength: number;
  /** 本轮开始 / 结束的服务端时间戳 */
  startedAt: number | null;
  deadline: number | null;
  players: SkiesPlayerView[];
  you: {
    id: string;
    progress: number;
    time: number | null;
    place: number | null;
    eliminated: boolean;
    score: number;
  };
  outcome?: GameOutcome;
}

export type SkiesAction = {
  type: "skies.finish";
  round: number;
  /** 客户端自己计的用时（秒） */
  time: number;
  /** 每 1/120 秒一个字节的输入日志，base64 */
  log: string;
};

export type PartyGameView =
  | MostLikelyView
  | RelayView
  | UndercoverView
  | TwoTruthsView
  | SyncTapView
  | DefuseView
  | LockpickView
  | WerewolfView
  | SkiesView;

export type PartyGameAction =
  | MostLikelyAction
  | RelayAction
  | UndercoverAction
  | TwoTruthsAction
  | SyncTapAction
  | DefuseAction
  | LockpickAction
  | WerewolfAction
  | SkiesAction;

/* ---------- 028 手机当摄像头（WebRTC） ---------- */

/** WebRTC SDP；服务端只转发，不解析、不存储。 */
export interface CameraDescription {
  type: "offer" | "answer";
  sdp: string;
}

export type ErrorCode =
  | "PROTOCOL_ERROR"
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "NAME_TAKEN"
  | "BAD_TOKEN"
  | "BAD_PHASE"
  | "NOT_HOST"
  | "RATE_LIMITED"
  | "KICKED"
  | "REPLACED"
  | "INTERNAL";

export interface Envelope {
  v: 1;
  id?: string;
  ts?: number;
}

export type ClientMessage =
  | (Envelope & {
      type: "room.create";
      data: { name: string; role: Role; gameId?: string; avatar?: Avatar };
    })
  | (Envelope & {
      type: "room.join";
      data: {
        code: string;
        name?: string;
        role?: Role;
        token?: string;
        avatar?: Avatar;
        /** 入座页期望的座位；服务端可以改派 */
        seat?: number;
        /** 坐下即准备；只对 player 生效 */
        ready?: boolean;
      };
    })
  | (Envelope & { type: "room.leave"; data: Record<string, never> })
  | (Envelope & { type: "player.ready"; data: { ready: boolean } })
  | (Envelope & { type: "player.move"; data: { x: number; z: number; facing?: number } })
  | (Envelope & { type: "player.update"; data: { name?: string; avatar?: Avatar } })
  | (Envelope & { type: "player.kick"; data: { playerId: string } })
  | (Envelope & { type: "room.hostplays"; data: { enabled: boolean } })
  | (Envelope & { type: "chat.send"; data: { text: string } })
  | (Envelope & { type: "game.select"; data: { gameId: string } })
  | (Envelope & {
      type: "game.settings";
      data: { settings?: YiyuSettings; draw?: DrawSettingsPatch };
    })
  | (Envelope & { type: "game.start"; data: Record<string, never> })
  | (Envelope & { type: "game.action"; data: { action: GameAction } })
  | (Envelope & { type: "game.back"; data: Record<string, never> })
  | (Envelope & {
      type: "skies.progress";
      data: { round: number; seq: number; s: number; x: number; y: number; finished: boolean };
    })
  | (Envelope & { type: "camera.join"; data: { code: string } })
  | (Envelope & { type: "camera.watch"; data: { active: boolean } })
  | (Envelope & {
      type: "camera.signal";
      data: { description: CameraDescription };
    })
  | (Envelope & { type: "ping"; data: { t: number } });

export type ServerMessage =
  | {
      v: 1;
      type: "welcome";
      data: { clientId: string; protocol: number; serverTime: number; buildId: string };
    }
  | { v: 1; type: "room.created"; data: { room: Room; you: Player; token: string } }
  | { v: 1; type: "room.state"; data: RoomStatePayload }
  | {
      v: 1;
      type: "player.moved";
      data: { playerId: string; x: number; z: number; facing: number };
    }
  | { v: 1; type: "chat.message"; data: ChatMessage }
  | {
      v: 1;
      type: "draw.delta";
      data: {
        strokeId: string;
        points: DrawPoint[];
        color: string;
        width: number;
        start: boolean;
      };
    }
  | { v: 1; type: "draw.clear"; data: Record<string, never> }
  | {
      v: 1;
      type: "skies.frame";
      data: {
        round: number;
        players: { id: string; s: number; x: number; y: number; finished: boolean }[];
      };
    }
  | { v: 1; type: "camera.peer"; data: { connected: boolean } }
  | { v: 1; type: "camera.signal"; data: { description: CameraDescription } }
  | { v: 1; type: "pong"; data: { t: number; serverTime: number } }
  | { v: 1; type: "ack"; data: { id: string } }
  | { v: 1; type: "error"; data: { code: ErrorCode; message: string; fatal?: boolean } };

export function isRoomCode(value: string): boolean {
  if (value.length !== ROOM_CODE_LEN) return false;
  for (const ch of value) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}
