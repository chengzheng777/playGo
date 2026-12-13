import { describe, expect, it } from "vitest";
import { decideBot } from "../server/bots/index";
import {
  createOpenAiCompatibleClient,
  decideTwoTruthsWithLlm,
  type LlmClient,
  parseTwoTruthsLines,
  readLlmConfig,
} from "../server/bots/llm";
import { BotRunner } from "../server/bots/runner";
import type { BotDecision } from "../server/bots/types";
import type { RoomRecord } from "../server/rooms";
import type { GameAction, PartyPlayerView, Player, TwoTruthsView } from "../shared/protocol";

const avatar = { text: "A", color: "#38bdf8" };

function partyPlayer(id: string, isBot = false): PartyPlayerView {
  return { id, name: id, avatar, connected: true, isBot };
}

function twoTruthsView(overrides: Partial<TwoTruthsView> = {}): TwoTruthsView {
  return {
    gameId: "two-truths",
    phase: "write",
    roundIndex: 1,
    subjectId: null,
    lines: null,
    deadline: Date.now() + 60_000,
    players: [partyPlayer("b1", true), partyPlayer("p1")],
    submittedIds: [],
    votedIds: [],
    reveal: null,
    scores: [],
    ...overrides,
  };
}

function fakeLlm(content: string | (() => Promise<{ text: string; model: string }>)): LlmClient {
  return {
    model: "fake-model",
    async complete() {
      if (typeof content === "string") return { text: content, model: "fake-model" };
      return content();
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("LLM 配置", () => {
  it("未配置或只配置一半时不启用", () => {
    expect(readLlmConfig({})).toBeNull();
    expect(readLlmConfig({ PLAYGO_LLM_BASE_URL: "https://api.example.com/v1" })).toBeNull();
    expect(readLlmConfig({ PLAYGO_LLM_MODEL: "fast-model" })).toBeNull();
  });

  it("完整配置时使用默认值和可选密钥", () => {
    const config = readLlmConfig({
      PLAYGO_LLM_BASE_URL: "https://api.example.com/v1",
      PLAYGO_LLM_MODEL: "fast-model",
      PLAYGO_LLM_API_KEY: "  sk-test  ",
    });

    expect(config).toMatchObject({
      baseUrl: "https://api.example.com/v1",
      model: "fast-model",
      apiKey: "sk-test",
      timeoutMs: 4_000,
      maxTokens: 160,
      temperature: 0.9,
    });
  });

  it("支持强制关闭、非法 URL 和数值夹紧", () => {
    const base = {
      PLAYGO_LLM_BASE_URL: "https://api.example.com/v1",
      PLAYGO_LLM_MODEL: "fast-model",
    };
    expect(readLlmConfig({ ...base, PLAYGO_LLM_ENABLED: "false" })).toBeNull();
    expect(readLlmConfig({ ...base, PLAYGO_LLM_BASE_URL: "not a url" })).toBeNull();

    const config = readLlmConfig({
      ...base,
      PLAYGO_LLM_ENABLED: "1",
      PLAYGO_LLM_TIMEOUT_MS: "100",
      PLAYGO_LLM_MAX_TOKENS: "9999",
      PLAYGO_LLM_TEMPERATURE: "5",
    });
    expect(config?.timeoutMs).toBe(1_000);
    expect(config?.maxTokens).toBe(512);
    expect(config?.temperature).toBe(1.5);
  });
});

describe("OpenAI 兼容客户端", () => {
  it("发送 chat/completions 请求并解析文本与用量", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      return jsonResponse({
        model: "fast-model",
        choices: [{ message: { content: "  你好  " } }],
        usage: { prompt_tokens: 7, completion_tokens: 3 },
      });
    };

    const client = createOpenAiCompatibleClient({
      baseUrl: "https://api.example.com/v1/",
      apiKey: "sk-test",
      model: "fast-model",
      timeoutMs: 1_000,
      maxTokens: 64,
      temperature: 0.7,
      fetchImpl,
    });

    const response = await client.complete({
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 20,
    });

    expect(response.text).toBe("你好");
    expect(response.usage).toEqual({ promptTokens: 7, completionTokens: 3 });
    const first = calls[0];
    expect(first?.url).toBe("https://api.example.com/v1/chat/completions");
    const headers = (first?.init.headers ?? {}) as Record<string, string>;
    expect(headers.authorization).toBe("Bearer sk-test");

    const body = JSON.parse(String(first?.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "fast-model",
      messages: [{ role: "user", content: "hi" }],
      max_tokens: 20,
      temperature: 0.7,
    });
  });

  it("非 2xx、空内容、超时都会抛错", async () => {
    const nonOk = createOpenAiCompatibleClient({
      baseUrl: "https://api.example.com/v1",
      model: "m",
      timeoutMs: 1_000,
      maxTokens: 64,
      temperature: 0.7,
      fetchImpl: async () => new Response("bad gateway", { status: 502 }),
    });
    await expect(nonOk.complete({ messages: [] })).rejects.toThrow(/HTTP 502/);

    const empty = createOpenAiCompatibleClient({
      baseUrl: "https://api.example.com/v1",
      model: "m",
      timeoutMs: 1_000,
      maxTokens: 64,
      temperature: 0.7,
      fetchImpl: async () => jsonResponse({ choices: [{ message: { content: "   " } }] }),
    });
    await expect(empty.complete({ messages: [] })).rejects.toThrow(/空内容/);

    const slow: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    const timeout = createOpenAiCompatibleClient({
      baseUrl: "https://api.example.com/v1",
      model: "m",
      timeoutMs: 10,
      maxTokens: 64,
      temperature: 0.7,
      fetchImpl: slow,
    });
    await expect(timeout.complete({ messages: [] })).rejects.toThrow(/超时/);
  });

  it("没有密钥时不发送 Authorization", async () => {
    let headers: Record<string, string> = {};
    const fetchImpl: typeof fetch = async (_input, init) => {
      headers = init?.headers as Record<string, string>;
      return jsonResponse({ choices: [{ message: { content: "ok" } }] });
    };
    const client = createOpenAiCompatibleClient({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen3:8b",
      timeoutMs: 1_000,
      maxTokens: 64,
      temperature: 0.7,
      fetchImpl,
    });
    await client.complete({ messages: [] });
    expect(headers.authorization).toBeUndefined();
  });
});

describe("两真一假模型输出校验", () => {
  it("接受标准 JSON、代码块和前后说明", () => {
    const expected = ["我养过一只橘猫", "我会做番茄炒蛋", "我坐过火箭"];
    expect(parseTwoTruthsLines(JSON.stringify(expected))).toEqual(expected);
    expect(parseTwoTruthsLines(`\`\`\`json\n${JSON.stringify(expected)}\n\`\`\``)).toEqual(
      expected,
    );
    expect(parseTwoTruthsLines(`好的：${JSON.stringify(expected)} 希望你喜欢`)).toEqual(expected);
  });

  it("拒绝数量不对、重复、过短、过长和带换行的输出", () => {
    expect(parseTwoTruthsLines("不是 JSON")).toBeNull();
    expect(parseTwoTruthsLines(JSON.stringify(["只有一句"]))).toBeNull();
    expect(
      parseTwoTruthsLines(JSON.stringify(["我养过一只橘猫", "我养过一只橘猫", "我坐过火箭"])),
    ).toBeNull();
    expect(parseTwoTruthsLines(JSON.stringify(["短", "我会做番茄炒蛋", "我坐过火箭"]))).toBeNull();
    expect(
      parseTwoTruthsLines(
        JSON.stringify(["我养过一只橘猫", "我会做番茄炒蛋", "我坐过火箭".repeat(10)]),
      ),
    ).toBeNull();
    expect(
      parseTwoTruthsLines(JSON.stringify(["我养过\n一只橘猫", "我会做番茄炒蛋", "我坐过火箭"])),
    ).toBeNull();
  });

  it("模型返回合规三句时直接用，失败时回退句库", async () => {
    const view = twoTruthsView();
    const ok = await decideTwoTruthsWithLlm(
      view,
      "b1",
      fakeLlm(JSON.stringify(["我养过一只橘猫", "我会做番茄炒蛋", "我坐过火箭"])),
    );
    expect(ok?.type).toBe("write");
    if (ok?.type === "write") {
      expect(ok.lines).toEqual(["我养过一只橘猫", "我会做番茄炒蛋", "我坐过火箭"]);
    }

    const fallback = await decideTwoTruthsWithLlm(view, "b1", fakeLlm("不是 JSON"));
    expect(fallback?.type).toBe("write");
    if (fallback?.type === "write") expect(new Set(fallback.lines).size).toBe(3);

    const thrown = await decideTwoTruthsWithLlm(
      view,
      "b1",
      fakeLlm(async () => {
        throw new Error("network down");
      }),
    );
    expect(thrown?.type).toBe("write");

    expect(
      await decideTwoTruthsWithLlm(twoTruthsView({ phase: "vote" }), "b1", fakeLlm("[]")),
    ).toBeNull();
    expect(
      await decideTwoTruthsWithLlm(twoTruthsView({ submittedIds: ["b1"] }), "b1", fakeLlm("[]")),
    ).toBeNull();
  });
});

describe("异步电脑决策", () => {
  it("decideBot 在配置 LLM 时返回 Promise，并在两真一假写词阶段使用模型", async () => {
    const botPlayer = { id: "b1", isBot: true } as Player;
    const record = {
      party: {
        gameId: "two-truths",
        viewFor: () => twoTruthsView(),
      },
      uno: null,
      room: {
        code: "TEST",
        phase: "playing",
        players: [botPlayer],
      },
    } as unknown as RoomRecord;

    const result = decideBot(record, botPlayer, Date.now(), {
      lockpickSentStage: null,
      llm: fakeLlm(JSON.stringify(["我养过一只橘猫", "我会做番茄炒蛋", "我坐过火箭"])),
    });
    expect(result).toBeInstanceOf(Promise);
    const decision = await result;
    expect(decision?.action?.type).toBe("write");
  });

  it("BotRunner 等待 Promise 后应用动作并广播", async () => {
    const botPlayer = {
      id: "b1",
      name: "电脑·小蓝",
      avatar,
      role: "player",
      seat: 0,
      ready: true,
      connected: true,
      joinedAt: 0,
      isBot: true,
    } as Player;

    const record = {
      party: {
        gameId: "two-truths",
        phase: "write",
        viewFor: () => twoTruthsView(),
      },
      uno: null,
      room: {
        code: "TEST",
        phase: "playing",
        players: [botPlayer],
      },
    } as unknown as RoomRecord;

    const applied: GameAction[] = [];
    let broadcasts = 0;
    const runner = new BotRunner(
      {
        applyAction: (_record, _botId, action) => {
          applied.push(action);
          return true;
        },
        broadcast: () => {
          broadcasts += 1;
        },
        chat: () => undefined,
      },
      {
        decide: async () => ({
          action: { type: "vote", targetId: "p1" },
          delayMs: 0,
        }),
      },
    );

    runner.start(record);
    runner.tick(record, Date.now() + 2_000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(applied).toEqual([{ type: "vote", targetId: "p1" }]);
    expect(broadcasts).toBe(1);
  });

  it("等待期间不会重复发起同一台电脑的请求", async () => {
    const botPlayer = { id: "b1", isBot: true } as Player;
    const record = {
      party: { gameId: "two-truths", viewFor: () => twoTruthsView() },
      uno: null,
      room: { code: "TEST", phase: "playing", players: [botPlayer] },
    } as unknown as RoomRecord;

    let calls = 0;
    const runner = new BotRunner(
      { applyAction: () => false, broadcast: () => undefined, chat: () => undefined },
      {
        decide: () => {
          calls += 1;
          return new Promise<never>(() => undefined);
        },
      },
    );

    runner.start(record);
    runner.tick(record, Date.now() + 2_000);
    runner.tick(record, Date.now() + 2_500);
    expect(calls).toBe(1);
  });

  it("等待期间换局时丢弃异步结果", async () => {
    const botPlayer = { id: "b1", isBot: true } as Player;
    const record = {
      party: { gameId: "two-truths", viewFor: () => twoTruthsView() },
      uno: null,
      room: { code: "TEST", phase: "playing", players: [botPlayer] },
    } as unknown as RoomRecord;

    let resolveDecision: ((value: BotDecision | null) => void) | undefined;
    const applied: GameAction[] = [];
    const runner = new BotRunner(
      {
        applyAction: (_record, _botId, action) => {
          applied.push(action);
          return true;
        },
        broadcast: () => undefined,
        chat: () => undefined,
      },
      {
        decide: () =>
          new Promise<BotDecision | null>((resolve) => {
            resolveDecision = resolve;
          }),
      },
    );

    runner.start(record);
    runner.tick(record, Date.now() + 2_000);
    (record as unknown as { party: unknown }).party = {
      gameId: "two-truths",
      viewFor: () => twoTruthsView(),
    };
    resolveDecision?.({
      action: { type: "vote", targetId: "p1" },
      delayMs: 0,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(applied).toHaveLength(0);
  });
});
