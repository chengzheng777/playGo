import type { TwoTruthsAction, TwoTruthsView } from "../../shared/protocol";

/**
 * 两真一假句库：都是「我……」的通用短句，不涉及具体真人。
 * 电脑的「真话」只是设定，不要当成真实经历。
 */
const LINES: readonly string[] = [
  "我养过一只橘猫",
  "我会做番茄炒蛋",
  "我坐过绿皮火车",
  "我学过三年吉他",
  "我恐高但坐过缆车",
  "我大学住过六楼",
  "我吃过凌晨的火锅",
  "我收集过车票",
  "我跑过两次半马",
  "我在海边看过日出",
  "我丢过三次钥匙",
  "我怕打雷但喜欢下雨",
  "我小学当过广播员",
  "我养死过一盆仙人掌",
  "我会一点手语",
  "我坐过双层巴士",
  "我在雪地里摔过跤",
  "我吃过自己做的月饼",
  "我给朋友写过信",
  "我背过整段课文",
  "我坐飞机错过过航班",
  "我会用缝纫机",
  "我住过带天井的老房子",
  "我在演唱会上哭过",
  "我学过一学期围棋",
  "我养过一只仓鼠",
  "我能徒手开罐头",
  "我在雨里跑过一公里",
  "我睡过帐篷",
  "我吃过仙人掌果",
];

function pickThree(): [string, string, string] {
  const pool = [...LINES];
  for (let index = 0; index < 3; index += 1) {
    const swap = index + Math.floor(Math.random() * (pool.length - index));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  return [pool[0], pool[1], pool[2]];
}

/** 两真一假：写三句 + 投票 */
export function decideTwoTruths(view: TwoTruthsView, botId: string): TwoTruthsAction | null {
  if (view.phase === "write") {
    if (view.submittedIds.includes(botId)) return null;
    return { type: "write", lines: pickThree() };
  }

  if (view.phase === "vote") {
    if (view.subjectId === botId || view.votedIds.includes(botId)) return null;
    return { type: "vote", index: Math.floor(Math.random() * 3) };
  }

  return null;
}
