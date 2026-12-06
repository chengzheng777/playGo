/**
 * 021 经典狼人杀 · 系统主持台词。
 *
 * 这是「预生成语音」的唯一事实源：
 * - 游戏状态机只发 lineId，大屏按 id 播 `public/voice/werewolf/<id>.mp3`；
 * - `node scripts/tts/build-werewolf-voice.mjs` 按这张表批量生成音频。
 *
 * 变量统一用「座位号」而不是昵称：座位 1–12 各有一条 `seat-N` 音频，
 * 需要念位置时按「固定句 + 座位句 + 后缀」拼，避免运行时合成任意文本。
 */

export type WerewolfLineGroup =
  | "open"
  | "guard"
  | "wolf"
  | "witch"
  | "seer"
  | "dawn"
  | "speech"
  | "vote"
  | "end"
  | "seat";

export interface WerewolfLine {
  id: string;
  group: WerewolfLineGroup;
  text: string;
  /** 覆盖默认语速，例如夜间的句子放慢一点 */
  rate?: string;
}

/** 主持音色：云希，男声，偏稳；换成别的音色要整批重生成 */
export const WEREWOLF_VOICE = "zh-CN-YunxiNeural";
export const WEREWOLF_DEFAULT_RATE = "-8%";

export const WEREWOLF_LINES: readonly WerewolfLine[] = [
  // 开场
  { id: "open-game", group: "open", text: "游戏开始，请确认你的身份牌。" },
  { id: "open-night", group: "open", text: "天黑请闭眼。", rate: "-14%" },

  // 守卫（10 人以上）
  { id: "guard-wake", group: "guard", text: "守卫请睁眼。", rate: "-14%" },
  { id: "guard-pick", group: "guard", text: "请选择今晚要守护的玩家。" },
  { id: "guard-sleep", group: "guard", text: "守卫请闭眼。", rate: "-14%" },

  // 狼人
  { id: "wolf-wake", group: "wolf", text: "狼人请睁眼。", rate: "-14%" },
  { id: "wolf-pick", group: "wolf", text: "请选择今晚要击杀的目标。" },
  { id: "wolf-sleep", group: "wolf", text: "狼人请闭眼。", rate: "-14%" },

  // 女巫
  { id: "witch-wake", group: "witch", text: "女巫请睁眼。", rate: "-14%" },
  { id: "witch-victim", group: "witch", text: "今晚，他倒下了。" },
  { id: "witch-save", group: "witch", text: "你要使用解药吗？" },
  { id: "witch-poison", group: "witch", text: "你要使用毒药吗？" },
  { id: "witch-sleep", group: "witch", text: "女巫请闭眼。", rate: "-14%" },

  // 预言家
  { id: "seer-wake", group: "seer", text: "预言家请睁眼。", rate: "-14%" },
  { id: "seer-pick", group: "seer", text: "请选择你要查验的玩家。" },
  { id: "seer-sleep", group: "seer", text: "预言家请闭眼。", rate: "-14%" },

  // 天亮
  { id: "dawn", group: "dawn", text: "天亮了，请睁眼。" },
  { id: "dawn-dead", group: "dawn", text: "昨晚，", rate: "-14%" },
  { id: "dawn-peace", group: "dawn", text: "昨晚是平安夜。" },
  { id: "dawn-multi", group: "dawn", text: "昨晚有多名玩家倒下。" },
  { id: "seat-out", group: "dawn", text: "玩家出局。" },
  { id: "dawn-cause-hidden", group: "dawn", text: "死因不公布。" },

  // 发言与遗言
  { id: "last-words-start", group: "speech", text: "请留遗言。" },
  { id: "last-words-time", group: "speech", text: "遗言时间到。" },
  { id: "speech-start", group: "speech", text: "请从死者下一位开始，依次发言。" },
  { id: "speech-next", group: "speech", text: "请下一位玩家发言。" },
  { id: "speech-time", group: "speech", text: "发言时间到。" },
  { id: "speech-mute", group: "speech", text: "请保持安静，不要插话。", rate: "-10%" },

  // 投票
  { id: "vote-start", group: "vote", text: "发言结束，请投票。" },
  { id: "vote-done", group: "vote", text: "投票结束。" },
  { id: "vote-tie", group: "vote", text: "出现平票，请平票玩家进行 PK 发言。" },
  { id: "vote-tie-again", group: "vote", text: "再次平票，本轮无人出局。" },
  { id: "vote-out", group: "vote", text: "玩家被放逐。" },
  { id: "hunter-shot", group: "vote", text: "猎人请选择是否开枪。" },
  { id: "hunter-pass", group: "vote", text: "猎人没有开枪。" },

  // 结算
  { id: "end-good", group: "end", text: "所有狼人出局，好人阵营获胜。" },
  { id: "end-wolf", group: "end", text: "狼人阵营获胜。" },
  { id: "end-reveal", group: "end", text: "本局结束，请公布身份。" },
  { id: "end-again", group: "end", text: "想再来一局的话，请房主准备。" },
];

/** 座位号音频：1–12 号，拼句子时用 */
export const WEREWOLF_SEAT_LINES: readonly WerewolfLine[] = Array.from(
  { length: 12 },
  (_, index) => ({
    id: `seat-${index + 1}`,
    group: "seat" as const,
    text: `${index + 1} 号`,
  }),
);

export const WEREWOLF_ALL_LINES: readonly WerewolfLine[] = [
  ...WEREWOLF_LINES,
  ...WEREWOLF_SEAT_LINES,
];

export function werewolfLineAudio(id: string): string {
  return `/voice/werewolf/${id}.mp3`;
}
