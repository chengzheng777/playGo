# playGo

[![CI](https://github.com/chengzheng777/playGo/actions/workflows/ci.yml/badge.svg)](https://github.com/chengzheng777/playGo/actions/workflows/ci.yml)

局域网多人 Web 游戏平台：PC 起本地服务并创建房间，手机扫码即加入。

## 状态

**M4：一愚惊人 + 一起 UNO + 拍颜色**（2026-11-05）。
房主电脑当大屏，手机玩家分队、出牌或拍照；回合制玩法用 WebSocket 足够。

## 快速开始

```bash
git clone https://github.com/chengzheng777/playGo.git
cd playGo
pnpm install
pnpm dev
```

浏览器打开 <http://localhost:8787>。第一次会先让你建一个用户（名字 + 头像），之后这台设备就记住了。
电脑端在大厅选游戏、开房；手机端大厅把房间列表放在最前面，底部有「创建房间」按钮，点开后再选游戏。

进入房间后房主还能换游戏、改规则；手机扫码后先进入像素房间，走到空椅旁坐下就加入并准备。大厅里有和入座场景同一间 3D 像素候场房：准备后仍能站起来在桌边走动，位置会同步给房间里的其他人；PC 大厅把候场房作为主界面，聊天在场景左下悬浮，游戏、玩家、设置和邀请从场景按钮打开居中弹窗。都坐下后房主点「开始游戏」。

手机和电脑要在**同一个 WiFi**；Windows 首次运行时防火墙会弹窗，勾选「专用网络」。

## 打包（Windows）

```bash
pnpm package:win
```

产出 `release/playGo-<版本>-win-x64.zip`（约 26 MB）。解压后双击 `playGo.exe`：

- 自带 Node 运行时，目标电脑**不需要装 Node**
- **没有命令行窗口**：双击后自动用默认浏览器打开游戏页面
- 托盘图标：打开游戏 / 在浏览器中打开 / 退出
- 手机连同一个 WiFi，扫码加入

包内是 `runtime/node.exe` + `app/server.mjs`（服务端单文件）+ `app/dist`（前端产物）+ `playGo.exe`（WinForms 启动器）。

### 桌面安装版（Electron + NSIS）

```bash
pnpm package:app
```

产出 `release/app/playGo-<版本>-setup-x64.exe`（约 150 MB）：

- 安装到当前用户，创建桌面 / 开始菜单快捷方式，带卸载入口（“应用和功能”里可见）
- 独立窗口，没有命令行黑框，带应用图标
- 服务端作为 Electron 子进程在后台启动，窗口直接打开游戏大厅
- 单实例：重复双击会聚焦已有窗口；关闭窗口即退出，后台服务一起结束
- 主进程打进 asar，服务端与 `dist/` 作为 `extraResources` 放在 asar 外；exe 带产品名和版本资源
- `release/app/win-unpacked/` 是未打包目录，方便排查启动问题
- 只想快速验打包链路时设 `PLAYGO_DIR_ONLY=1`，只生成 `win-unpacked`，不跑 NSIS

**自动更新**：构建时设置 `PLAYGO_UPDATE_URL`（一个能放静态文件的 HTTPS 目录），electron-builder 会生成 `latest.yml`；把 `latest.yml`、安装包和 `*.blockmap` 一起上传到该目录即可。安装版启动 10 秒后检查一次，之后每 6 小时检查；下载完成后询问是否重启安装。更新源必须走 HTTPS；正式分发建议同时做代码签名，否则无法验证更新包的发布者。

```powershell
$env:PLAYGO_UPDATE_URL="https://dl.example.com/playgo"; pnpm package:app
```

**代码签名**：设置 `CSC_LINK`（.pfx 路径或 base64）和 `CSC_KEY_PASSWORD` 后，electron-builder 会自动签名；不设置也能构建，但首次运行可能触发 SmartScreen。

> 本地打包会从 GitHub 下载 NSIS 工具链；网络不通时可设置 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。CI 的 `windows-latest` 环境会自动完成安装包构建，有证书时同时签名。

## 公网访问（可选）

默认只监听局域网，手机需要和电脑同一个 WiFi。要让不在同一网络的朋友加入：

1. 在路由器上把 **8787** 端口映射到这台电脑，或用 `cloudflared` / `ngrok` 做内网穿透；
2. 房间二维码面板把「分享方式」切到「公网」，填入公网地址；
3. 二维码和复制出来的链接会改用这个地址。

也可以启动时直接指定（PowerShell）：

```powershell
$env:PLAYGO_PUBLIC_URL="https://xxxx.trycloudflare.com"; pnpm start
$env:PLAYGO_HOST="127.0.0.1"; pnpm dev   # 只允许本机访问
```

- `PLAYGO_PUBLIC_URL`：服务端默认公网地址，二维码面板会自动切到公网
- `PLAYGO_HOST`：监听地址，默认 `0.0.0.0`；填 `127.0.0.1` 可只允许本机

注意：公网暴露后，拿到链接的人都能加入；不需要时切回局域网或关掉穿透。应用本身不做端口映射，公网可达依赖路由器或隧道。

## 远程服务版（Docker）

如果有一台公网服务器，可以把同一套服务端常驻部署，玩家不需要和房主在同一网络：

```bash
cd deploy
cp .env.example .env    # 填域名和 https 地址
docker compose up -d --build
```

`deploy/docker-compose.yml` 会起两个容器：playGo（Node 服务，只监听容器网络）和 Caddy（自动申请 HTTPS、反代 HTTP/WebSocket）。远程模式默认关闭全服房间列表，只能扫码或输房间码加入；容量、Origin 白名单、按 IP 限连接等参数都在 `deploy/.env` / compose 里。

完整架构、容量评估、安全清单和扩容路线见 **[远程服务版部署](docs/REMOTE.md)**。

也可以在 GitHub 上打：推送 `v*` tag，或手动运行 **Release** 工作流（Actions → Release → Run workflow）。工作流在 `windows-latest` 上构建，把便携包、安装包和更新清单附到 Release / Artifact。

## 玩法：一愚惊人

- **房主电脑是大屏 / 主持人**：显示当前词语、模式、倒计时和比分，不参加分队。
- **手机玩家**：自动分成青队 / 橙队，背对电脑屏幕答题。大厅里能看到房主选的游戏和当前规则，点「加入游戏」就算参赛。
- 每回合随机一种描述方式：**语言 / 动作 / 抢答 / 你画我猜**。
- 描述者站在电脑前看词，队友背对屏幕听描述；猜对后由**描述者或房主**点「猜对了」，该队 +1。
- **抢答**回合所有手机玩家都能输入答案，谁先答对，分算谁的队。
- 60 秒一回合，先到 **8 分**获胜；两者都能由房主在大厅调整（目标分 5/8/10/12，回合 30/45/60/90 秒）。
- 至少需要 2 名手机玩家（房主不参赛）。

### 一起 UNO

- 每人 7 张牌，按颜色 / 数字 / 功能牌出牌，先出完手牌获胜。
- 支持跳过、反转、+2、变色、+4；摸牌后可出则直接点牌，不出点「不出」。
- 大屏观战，玩家在手机上点牌出；房主不参赛。

### 拍颜色

- 每轮随机一个颜色（珊瑚橙、薄荷绿、天空蓝…），40 秒内用手机拍一张照片。
- 取照片**中心区域的平均色**，在 Lab 色彩空间里和目标色比距离，越接近排名越高。
- 得分 = **100 − 色差**（保留一位小数），满分 100；排名只决定展示顺序，不按名次发固定分。共 3 轮，总分最高获胜。
- 大屏展示所有照片（拍立得样式）、色差和得分；手机上只显示自己的结果。
- 拍照用的是系统相机 + 文件选择（`capture`），**不需要 HTTPS**，也不申请摄像头视频流，手机只做一次缩放取色，性能开销很小。

### 你画我猜

- 轮流由一名玩家在手机上画，**笔迹实时同步到 PC 大屏和所有手机**，猜的人在自己手机上也能看到。
- 其他人在手机上打字猜词；猜对的人得 10 分 + 剩余时间速度加成，画的人 +5。
- 每人默认画 1 轮，房主可设 1–3 轮、每轮 60–120 秒。
- 所有猜测（对错）都会同步给全场；总分相同按累计用时少者获胜。
- 大屏在作画阶段不显示词语；结束后房主可直接「再来一局」。
- 画布归一化坐标、60ms 一批增量发送，单局笔迹点数有上限，避免拖慢手机。
- 平板（含 iPad）自动使用手机布局，横屏不出现整页滚动；猜词框会随键盘上移。

### 头像

- 默认头像取名字首字，颜色由名字派生，同一个人每次进来一致。
- 点大厅右上角的头像可以换 emoji 和颜色，所有设备实时同步。

## 已验证的能力

- 创建房间，生成 4 位房间码与二维码（自动带局域网 IP）
- 首次打开创建本机用户（名字 + 头像），之后免填；大厅有用户栏可随时修改，房间内改会实时同步
- 大厅房间列表：实时刷新 + 手动刷新按钮，点一下就能加入；开局中的房间会标记并禁止加入
- 房间生命周期：没人（含房主）在线的房间立即从列表消失，30 秒后自动销毁
- 手机扫码加入、设置昵称与头像；房主与玩家角色分离
- 房间状态全量广播、准备状态同步、聊天
- 大厅规则设置：目标分与回合时长，房主改动实时同步；手机端能看到当前游戏与规则
- 断线后 90 秒内重连，座位与身份保留（进行中的游戏状态也会同步回来）
- 游戏大厅：一愚惊人、一起 UNO、拍颜色、你画我猜、谁是卧底、谁最可能、传画接龙、两真一假、同一秒、合作拆弹、协作开锁、经典狼人杀
- 一愚惊人：大屏播放词语、手机分队、回合轮换、四种模式、倒计时、抢答、计分、胜负
- 一起 UNO：发牌、出牌校验、跳过/反转/+2/变色/+4、摸牌与过牌、胜负
- 拍颜色：目标色、拍照取中心色、Lab 色差评分、拍立得展示、积分榜
- 你画我猜：轮流出题、笔迹实时同步大屏与手机、打字猜词、计分与轮次
- 词语只发给该看的人；UNO 手牌只发给本人；照片只在大屏揭晓时展示
- 关键节点动效：倒计时脉冲、答对彩带/闪光、结束庆祝，配合音效与震动

## 脚本

| 命令               | 说明                                       |
| ------------------ | ------------------------------------------ |
| `pnpm dev`         | 开发模式，Vite 中间件 + HMR，默认 8787     |
| `pnpm build`       | 构建前端到 `dist/`                         |
| `pnpm start`       | 生产模式，需先 build；`PORT=xxxx` 可改端口 |
| `pnpm typecheck`   | TypeScript 类型检查                        |
| `pnpm lint`        | Biome 检查（格式 + 规则）                  |
| `pnpm test`        | Vitest 单元测试（三个游戏的规则引擎）      |
| `pnpm coverage`    | 覆盖率报告，输出到 `coverage/`             |
| `pnpm smoke`       | 对着运行中的服务跑协议 + 游戏流程冒烟      |
| `pnpm e2e`         | 真浏览器端到端（需先起服务、装 Chrome）    |
| `pnpm verify`      | typecheck + lint + test + build            |
| `pnpm package:win` | 打 Windows 便携包到 `release/*.zip`        |
| `pnpm package:app` | 打 Electron 安装包（NSIS + 自动更新清单）  |

## 目录

```
server/            本地服务：HTTP、静态资源、WebSocket、房间与游戏
  index.ts         入口：端口选择、路由、Vite 中间件 / 静态资源
  hub.ts           连接管理、消息分发、广播、游戏 tick
  rooms.ts         房间与玩家状态（内存）
  games/yiyu.ts    一愚惊人规则引擎（服务端权威，大屏不参赛）
  games/words.ts   词库（只放服务端）
  net.ts           局域网网卡枚举
  firewall.ts      防火墙自检与一键放行
  qr.ts            二维码生成
shared/            前后端共享
  protocol.ts      协议类型与常量
  games.ts         游戏目录
  avatars.ts       默认头像与可选 emoji / 颜色
src/               浏览器端（React）
  store.ts         WebSocket 客户端、重连、状态
  views/           首页 / 加入页 / 大厅 / 游戏（大屏与手机两套）
  components/      二维码、玩家列表、聊天、倒计时环、彩带、头像
  lib/             震动、音效
docs/              设计与协议文档
scripts/           冒烟测试
```

## 手机连不上？

1. 确认手机连的是同一个 WiFi，不是 5G 蜂窝。
2. **Windows 防火墙放行这个程序**。规则按 exe 的完整路径匹配：开发时放行过系统 `node.exe`，打包版自带一个换了路径的 `node.exe`，等于新程序，入站请求会被整包丢掉（扫码后一直转圈）。三种放行方式任选：
   - 便携包 / 应用包：右键「修复防火墙.cmd」→「以管理员身份运行」；
   - 应用内：房间二维码下方会直接提示，点「一键放行」，在 UAC 弹窗选「是」；
   - 手动（管理员 PowerShell）：

     ```powershell
     netsh advfirewall firewall add rule name="playGo 局域网访问" dir=in action=allow program="D:\playGo\runtime\node.exe" enable=yes profile=any
     ```

3. 路由器若开了「AP 隔离 / 访客网络」，设备之间互相不通，换手机热点。
4. 二维码下方可以切换网卡；虚拟网卡（VPN、Docker、WSL）通常连不通。
5. 端口 8787 被占用时会自动换成 8788…，以启动日志里的地址为准。

## 下一步

| 阶段 | 内容                                        |
| ---- | ------------------------------------------- |
| M3   | 第二个游戏（你画我猜 / 谁是卧底），验证框架 |
| M4   | 单文件 exe 分发                             |

## 文档

- [游戏玩法](docs/games/README.md) —— 每个游戏一页：人数、规则、计分与技巧
- [设计与可行性评估](docs/DESIGN.md) —— 浏览器能力边界、通道选型、架构、局域网排障、里程碑
- [通信协议 v0.1](docs/PROTOCOL.md) —— WebSocket 消息定义、房间状态、游戏视图、重连与错误码
- [规格目录](specs/README.md) —— SDD 规格：每个游戏的规则、边界与验收标准
- [贡献指南](CONTRIBUTING.md) —— 开发流程、提交规范、完成定义
- [Git 分支与提交规范](docs/GIT.md) —— 分支命名、Conventional Commits、main 保护与 squash merge
- [AI 开发规范](AGENTS.md) —— Codex / Claude Code / Cursor / Copilot 的 SDD 指令入口
- [打包与分发](docs/PACKAGING.md) —— 单文件 exe 方案、Electron 与 Tauri 选型
- [远程服务版部署](docs/REMOTE.md) —— Docker + Caddy、容量、安全与扩容路线
- [更新日志](CHANGELOG.md) —— 版本变更记录
