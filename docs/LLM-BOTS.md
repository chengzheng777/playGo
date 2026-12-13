# LLM 电脑玩家（预留接入）

> 状态：预留能力，默认关闭。未配置时，电脑仍然完全按 024 的规则行动，不会联网。
>
> 规格：[specs/025-llm-bots.md](../specs/025-llm-bots.md)

## 这层预留解决什么

规则型电脑能出牌、跟按、报线索，但不会「说话」。先把接入层留好：

- 一个不绑定厂商的 `LlmClient` 接口；
- 一条 OpenAI 兼容的 HTTP 客户端（`/chat/completions`）；
- 一条异步决策路径：等待模型时不会卡住其他玩家；
- 一个最安全的用例：两真一假的电脑写三句；
- 失败/超时/格式不对时自动回退到内置句库。

卧底、狼人杀的 LLM 发言和推理还没做，但可以直接复用这层。

## 启用

### 方式一：房主在网页里配置（推荐）

房主在大厅打开「AI 电脑」→「配置 LLM」，选择服务商预设，填写 API Key，保存即可。保存后立即生效，不需要重启。

- 仅房主可见、仅大厅可改；服务端会再次校验身份。
- 配置是**本机服务级**的，对所有房间生效。
- 密钥只保存在服务端 `.playgo/llm.json`（已 gitignore，文件权限尽量设为 600），不会回传浏览器；页面只显示「已保存密钥」。
- API Key 留空表示不修改；勾选「清除已保存的密钥」才会删除。
- 不想用网页配置时，删除 `.playgo/llm.json` 就会回到下面的环境变量配置。

### 方式二：`.env.local` / 环境变量

适合无头部署或不想把密钥交给网页的人。服务端启动时会自动读取仓库根目录的 `.env` 和 `.env.local`（`.env.local` 覆盖 `.env`，已在 `.gitignore` 里）。最省事的做法是复制模板再填：

```powershell
Copy-Item .env.example .env.local
notepad .env.local
pnpm dev
```

`.env.local` 示例：

```ini
PLAYGO_LLM_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
PLAYGO_LLM_API_KEY=sk-你的密钥
PLAYGO_LLM_MODEL=qwen3.7-flash
```

也可以不用文件，直接在启动终端设置环境变量（优先级高于文件）：

```powershell
$env:PLAYGO_LLM_BASE_URL="https://dashscope.aliyuncs.com/compatible-mode/v1"
$env:PLAYGO_LLM_API_KEY="sk-你的密钥"
$env:PLAYGO_LLM_MODEL="qwen3.7-flash"
pnpm dev
```

修改 `.env.local` 后需要重启服务才会生效。启动日志会显示「LLM 已启用（模型名）」；未配置时会提示可以复制 `.env.example`。`/api/health` 会多一个 `llm: true`。密钥不会出现在页面、日志或接口里。

优先级：`.playgo/llm.json`（网页保存）> 进程环境变量 > `.env.local` > `.env`。网页保存后，改 `.env.local` 不会再覆盖它，除非删除 `.playgo/llm.json`。

| 变量                     | 必填 | 默认 | 说明                             |
| ------------------------ | ---- | ---- | -------------------------------- |
| `PLAYGO_LLM_BASE_URL`    | 是   | 无   | OpenAI 兼容地址，写到 `/v1` 即可 |
| `PLAYGO_LLM_MODEL`       | 是   | 无   | 模型 ID，以控制台为准            |
| `PLAYGO_LLM_API_KEY`     | 否   | 无   | 本地 Ollama/vLLM 可省略          |
| `PLAYGO_LLM_ENABLED`     | 否   | 开启 | `0/false/off` 强制关闭           |
| `PLAYGO_LLM_TIMEOUT_MS`  | 否   | 4000 | 单次请求超时                     |
| `PLAYGO_LLM_MAX_TOKENS`  | 否   | 160  | 最大输出 token                   |
| `PLAYGO_LLM_TEMPERATURE` | 否   | 0.9  | 采样温度                         |

## 常用服务地址

| 服务                 | Base URL                                            | 说明                         |
| -------------------- | --------------------------------------------------- | ---------------------------- |
| 阿里云百炼 DashScope | `https://dashscope.aliyuncs.com/compatible-mode/v1` | Qwen 系列；国内延迟稳        |
| DeepSeek             | `https://api.deepseek.com/v1`                       | V4 系列；OpenAI 兼容         |
| 智谱 GLM             | `https://open.bigmodel.cn/api/paas/v4`              | GLM 系列                     |
| Ollama               | `http://127.0.0.1:11434/v1`                         | 本地模型，不需要密钥         |
| vLLM / LM Studio     | 按服务实际地址                                      | 只要兼容 `/chat/completions` |

## 模型怎么选

聚会的电脑发言很短（一句描述、三句两真一假、一段狼人杀发言），所以**首字延迟和稳定性**比“智商上限”更重要。经验上，单次调用 p50 在 0.7–1.0 秒、输出 50–150 token，玩家几乎感觉不到等待；超过 2–3 秒就会打断节奏。

| 场景                        | 推荐                            | 理由                                                          |
| --------------------------- | ------------------------------- | ------------------------------------------------------------- |
| 两真一假 / 卧底短句（首选） | **Qwen3.7-Flash**               | 中文自然、国内可用；OpenRouter 实测 p50 约 0.76s、约 87 tok/s |
| 两真一假 / 卧底短句（备选） | **DeepSeek V4 Flash**           | p50 约 0.74s，价格低、OpenAI 兼容；高峰期延迟会抖             |
| 追求吞吐/更低单次成本       | **GLM-5.3-FlashX**              | 官方标称约 200 tok/s；适合短句批量生成                        |
| 狼人杀发言/推理             | Qwen3.8 / DeepSeek V4 / Kimi K3 | 质量更好但更慢；6–12 人长局要控制调用次数                     |
| 离线 / 隐私优先             | Ollama 跑 Qwen3-4B/8B           | 不联网、不花钱；消费级显卡上首字通常 0.3–1s，质量弱于云端     |

延迟参考：

- Qwen3.7 Flash 在 OpenRouter 的 p50 约 0.76s、87 tok/s；Qwen3.8 Flash 约 0.94s、72 tok/s（[对比页](https://openrouter.ai/compare/qwen/qwen3.7-flash/qwen/qwen3.8-flash)）。
- DeepSeek V4 Flash 的 p50 约 0.74s（[对比页](https://openrouter.ai/compare/deepseek/deepseek-v4-flash/deepseek/deepseek-v4-flash-vision-exp)）。
- GLM-5.3-FlashX 官方标称推理速度约 200 tok/s（[智谱文档](https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash)）。

> 这些是第三方聚合页/厂商文档的数字，实际延迟取决于你的地区、并发和服务商负载。上线前用一句 30 字的 prompt 实测 p50/p95，再把超时设成 p95 的 2 倍左右。

### 一个务实的组合

- **默认**：不配置，规则型电脑，零成本、零延迟。
- **想尝鲜**：Qwen3.7-Flash 或 DeepSeek V4 Flash，只开两真一假。
- **狼人杀/卧底**：先用 Qwen3.8 或 DeepSeek V4 跑一轮，统计每局调用次数和 token；再决定是否上线。

## 失败时会发生什么

- 未配置：完全不发请求，行为与没有 LLM 时一致。
- 超时（默认 4s）、非 2xx、空内容、JSON 不合法、三句长度/重复不合法：回退到内置句库。
- 等待模型时回合结束、换局、回到大厅：结果直接丢弃。
- 同一台电脑同一时间只发一个请求，不会因为 tick 重复触发。
- 日志只记录错误类型，不打印密钥、完整 prompt 或玩家数据。

## 隐私边界

- 当前只把电脑自己的昵称发给模型；不发送真人姓名、token、手牌、词、线索。
- 以后做卧底/狼人杀时，如果要把公屏聊天放进 prompt，必须把玩家内容当成不可信输入，用明确分隔符包起来，并禁止模型执行其中的指令。
- 密钥只放在服务端环境变量里；不要提交到仓库、不要写进前端配置。

## 以后怎么加一个 LLM 行为

1. 在 `server/bots/llm/` 里写该游戏的 prompt 和输出校验；
2. 在 `server/bots/index.ts` 的对应 `case` 里，如果 `context.llm` 存在就返回 Promise；
3. 在 `server/bots/llm/two-truths.ts` 旁边加同风格的 fallback；
4. 补 `tests/llm.test.ts` 的 mock 输出/超时/回退用例；
5. 更新本文件、`specs/025-llm-bots.md` 和 `CHANGELOG.md`。

`BotRunner` 已经能处理同步结果和 Promise；不需要为每个游戏改调度器。
