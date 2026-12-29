# 规格目录（SDD）

这个目录是 **Spec-Driven Development** 的落点：先写清「要什么、什么算完成」，再写实现。

## 流程

1. **Spec**：新增或修改 `specs/NNN-name.md`，写清背景、行为、接口、验收标准。
2. **实现**：按 spec 写代码；接口变更同步 `docs/PROTOCOL.md`。
3. **验收**：spec 里的验收项必须能被 `pnpm test`（纯逻辑）或 `pnpm smoke`（协议/流程）覆盖；覆盖不了的在 spec 里注明「手测」。
4. **归档**：合并后 spec 不删除，作为行为基线；行为变了就改 spec，再改代码。

## 约定

- 文件名：`001-room-and-lobby.md`，编号递增，不复用。
- 每个 spec 头部写状态：`draft` / `active` / `deprecated`。
- 验收项用 `- [ ]`，完成后改 `- [x]`。
- 不写实现细节（怎么循环、用什么变量），只写可观察的行为和边界。

## 现有规格

| 编号 | 内容                   | 状态   |
| ---- | ---------------------- | ------ |
| 001  | 用户、房间与大厅       | active |
| 002  | 一愚惊人               | active |
| 003  | 一起 UNO               | active |
| 004  | 拍颜色                 | active |
| 005  | 你画我猜               | active |
| 006  | 房间管理与对局聊天     | active |
| 007  | 房主参赛与独立大屏     | active |
| 008  | 像素房间入座           | active |
| 009  | 大厅像素房与位置同步   | active |
| 011  | 房间外观主题           | active |
| 012  | 糖果客厅 · 圣诞皮肤    | active |
| 013  | 设置 · 设备检测        | active |
| 014  | 传画接龙               | draft  |
| 015  | 谁最可能               | draft  |
| 016  | 谁是卧底               | draft  |
| 017  | 两真一假               | draft  |
| 018  | 同一秒                 | draft  |
| 019  | 合作拆弹               | draft  |
| 020  | 团队 Boss 战           | draft  |
| 021  | 经典狼人杀             | draft  |
| 022  | 协作开锁               | draft  |
| 026  | 键盘天空竞速           | active |
| 027  | 游戏开放状态（开发中） | active |
| 028  | 手机当摄像头（WebRTC） | active |
| 029  | 2026 年末热点词库      | active |

> 014–022 是设计稿（`draft`）：规则、边界、验收项已写清，尚未实现。
> 选品理由、上手难度（简单 / 复杂）、共享原语与排期见 [游戏池设计](../docs/GAMES-POOL.md)；
> 每篇的效果图在 `docs/games/img/`，重新生成用 `node mockups/build-docs.mjs`。实现前先确认各 spec 末尾的「待确认」。
