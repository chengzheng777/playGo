# playGo · AI 对局截图（13 个游戏）

截图来自 **2026-12-24 22:28–22:37 的第二轮复跑**：3 个 AI 的自动游玩脚本在真房间里又打了一遍，Chrome（本轮新开的窗口）用 `/s/N9GD` 的**观战大屏**身份实际渲染，逐局抓屏。

- 抓屏方式：CUA 窗口截图 → 裁掉 Chrome 的标签栏/地址栏/书签栏（上方 92px）→ PNG，1764×867。
- 第 1 局「谁最可能」是浏览器 100% 缩放抓的；之后把页面放大到 150%，字更清楚（所以第 1 局看起来会小一点）。
- 第二轮有随机性，胜负/比分和第一轮 [README.md](README.md) 可能略有差异；下面图中就是第二轮的真实结果。
- 43 张裁好的图都在 [screenshots/](screenshots/)；13 局总览拼图：[gallery-heroes.png](gallery-heroes.png)；全部缩略图：[contact-sheet.png](contact-sheet.png)。原始 CUA 截图与自动脚本/日志留在本地 `.tmp/`，未入库。
- 没有改任何产品代码；截图里大屏右上 `离开` 等是观战大屏自带 UI。

![13 个游戏总览](gallery-heroes.png)

## 01 · 谁最可能 most-likely

第二轮：AI-绿 5 > AI-蓝 4 > AI-橙 1。

![题目](screenshots/01-most-likely-question.png)
![揭晓](screenshots/01-most-likely-reveal.png)
![结算](screenshots/01-most-likely-ended.png)

## 02 · 两真一假 two-truths

第二轮 2/2/2 假平局；揭晓画面能看到「猜对 0 人 / 票数全是 0」的 BUG-1 现场。

![写作阶段](screenshots/02-two-truths-write.png)
![揭晓：BUG-1 现场](screenshots/02-two-truths-reveal.png)
![结算](screenshots/02-two-truths-ended.png)

## 03 · 同一秒 sync-tap

第二轮 12/12 全过、全队胜、剩 3 条命、最终 delta 1ms。

![倒计时](screenshots/03-sync-tap-countdown.png)
![窗口期](screenshots/03-sync-tap-window.png)
![本轮结果](screenshots/03-sync-tap-result.png)
![结算](screenshots/03-sync-tap-ended.png)

## 04 · 一起 UNO uno

第二轮蓝胜。

![开局](screenshots/04-uno-start.png)
![对局中](screenshots/04-uno-mid.png)
![结算](screenshots/04-uno-ended.png)

## 05 · 一愚惊人 yiyu

规则调快：目标分 3、20 秒；第二轮橙队 3:2 青队。

![描述回合](screenshots/05-yiyu-turn.png)
![揭晓](screenshots/05-yiyu-reveal.png)
![结算](screenshots/05-yiyu-ended.png)

## 06 · 你画我猜 draw

规则调快：每人 1 轮、30 秒。第二轮蓝 11 > 绿 5 > 橙 4。

![开局](screenshots/06-draw-start.png)
![作画中](screenshots/06-draw-mid.png)
![揭晓](screenshots/06-draw-reveal.png)
![结算](screenshots/06-draw-ended.png)

## 07 · 拍颜色 color

第二轮橙 270.4 > 绿 269.7 > 蓝 257.1。

![拍照阶段](screenshots/07-color-shoot.png)
![揭晓展示照片](screenshots/07-color-reveal.png)
![结算](screenshots/07-color-ended.png)

## 08 · 协作开锁 lockpick

第二轮 5/5 关全解、全队胜。

![开局](screenshots/08-lockpick-start.png)
![解题中](screenshots/08-lockpick-mid.png)
![结算](screenshots/08-lockpick-ended.png)

## 09 · 合作拆弹 defuse

第二轮 4/4 模块、0 失误、全队胜；开始画面能看到（缺了 4 条规则的）大屏手册。

![大屏手册](screenshots/09-defuse-start.png)
![结算](screenshots/09-defuse-ended.png)

## 10 · 键盘天空 skies

第二轮蓝 7 > 橙 4 > 绿 1。第 1 轮用有效 fixture；第 2/3 轮同一日志故意判 invalid。

![倒计时](screenshots/10-skies-countdown.png)
![本轮后段画面](screenshots/10-skies-result.png)
![结算](screenshots/10-skies-ended.png)

## 11 · 谁是卧底 undercover

第二轮 4 人（3 AI + 陪练1）；AI-绿是卧底并获胜。

![发词阶段](screenshots/11-undercover-word.png)
![描述阶段](screenshots/11-undercover-describe.png)
![投票阶段](screenshots/11-undercover-vote.png)
![结算](screenshots/11-undercover-ended.png)

## 12 · 传画接龙 relay

第二轮 4 人（3 AI + 陪练1）；4 条链走完后投票 c0=3、c1=1；`outcome` 仍然缺失（BUG-6）。

![写词](screenshots/12-relay-write.png)
![作画/猜词步骤](screenshots/12-relay-step.png)
![逐链揭晓](screenshots/12-relay-reveal.png)
![结算](screenshots/12-relay-ended.png)

## 13 · 经典狼人杀 werewolf

第二轮 6 人（3 AI + 3 陪练）：蓝=预言家、橙=女巫、绿=村民、陪练1/2=狼、陪练3=村民；第 3 天狼队胜。

![第 1 夜](screenshots/13-werewolf-night.png)
![天亮](screenshots/13-werewolf-dawn.png)
![发言](screenshots/13-werewolf-speech.png)
![结算](screenshots/13-werewolf-ended.png)
