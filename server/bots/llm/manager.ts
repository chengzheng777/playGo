import fs from "node:fs";
import path from "node:path";
import type { LlmConfigInput, LlmPublicSettings } from "../../../shared/protocol";
import { readLlmConfig } from "./config";
import { createOpenAiCompatibleClient } from "./openai";
import type { LlmClient } from "./types";

const CONFIG_DIR = ".playgo";
const CONFIG_FILE = "llm.json";

interface StoredSettings {
  version: 1;
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
}

const DEFAULT_SETTINGS: StoredSettings = {
  version: 1,
  enabled: false,
  baseUrl: "",
  model: "",
  apiKey: "",
  timeoutMs: 4_000,
  maxTokens: 160,
  temperature: 0.9,
};

export class LlmConfigError extends Error {}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function normalizeStored(raw: unknown): StoredSettings | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const baseUrl = typeof value.baseUrl === "string" ? value.baseUrl.trim() : "";
  const model = typeof value.model === "string" ? value.model.trim() : "";
  const enabled =
    value.enabled === true && Boolean(baseUrl) && Boolean(model) && isHttpUrl(baseUrl);

  return {
    version: 1,
    enabled,
    baseUrl,
    model,
    apiKey: typeof value.apiKey === "string" ? value.apiKey : "",
    timeoutMs: clamp(value.timeoutMs, DEFAULT_SETTINGS.timeoutMs, 1_000, 15_000),
    maxTokens: clamp(value.maxTokens, DEFAULT_SETTINGS.maxTokens, 32, 512),
    temperature: clamp(value.temperature, DEFAULT_SETTINGS.temperature, 0, 1.5),
  };
}

/**
 * 服务端 AI 配置：网页保存到 .playgo/llm.json；没有该文件时用环境变量。
 * 文件优先于环境变量；删除文件即可回到 .env / .env.local。
 */
export class LlmManager {
  private settings: StoredSettings;
  private client: LlmClient | null = null;
  private readonly file: string;

  constructor(root: string, env: NodeJS.ProcessEnv = process.env) {
    this.file = path.join(root, CONFIG_DIR, CONFIG_FILE);
    this.settings = this.readFile() ?? this.fromEnv(env);
    this.rebuild();
  }

  get enabled(): boolean {
    return this.settings.enabled;
  }

  get model(): string {
    return this.settings.model;
  }

  getClient(): LlmClient | null {
    return this.client;
  }

  publicSettings(): LlmPublicSettings {
    return {
      enabled: this.settings.enabled,
      baseUrl: this.settings.baseUrl,
      model: this.settings.model,
      hasApiKey: this.settings.apiKey.length > 0,
      timeoutMs: this.settings.timeoutMs,
      maxTokens: this.settings.maxTokens,
      temperature: this.settings.temperature,
    };
  }

  update(input: LlmConfigInput): LlmPublicSettings {
    const baseUrl = input.baseUrl.trim();
    const model = input.model.trim();
    if (input.enabled && (!baseUrl || !model)) {
      throw new LlmConfigError("启用 LLM 需要填写 Base URL 和模型");
    }
    if (baseUrl && !isHttpUrl(baseUrl)) {
      throw new LlmConfigError("Base URL 必须是 http(s) 地址");
    }

    let apiKey = this.settings.apiKey;
    if (input.clearApiKey) apiKey = "";
    else if (typeof input.apiKey === "string" && input.apiKey.trim()) {
      apiKey = input.apiKey.trim();
    }

    const next: StoredSettings = {
      version: 1,
      enabled: input.enabled,
      baseUrl,
      model,
      apiKey,
      timeoutMs: clamp(input.timeoutMs, this.settings.timeoutMs, 1_000, 15_000),
      maxTokens: clamp(input.maxTokens, this.settings.maxTokens, 32, 512),
      temperature: clamp(input.temperature, this.settings.temperature, 0, 1.5),
    };

    this.writeFile(next);
    this.settings = next;
    this.rebuild();
    return this.publicSettings();
  }

  private fromEnv(env: NodeJS.ProcessEnv): StoredSettings {
    const config = readLlmConfig(env);
    if (!config) return { ...DEFAULT_SETTINGS };
    return {
      version: 1,
      enabled: true,
      baseUrl: config.baseUrl,
      model: config.model,
      apiKey: config.apiKey ?? "",
      timeoutMs: config.timeoutMs,
      maxTokens: config.maxTokens,
      temperature: config.temperature,
    };
  }

  private rebuild(): void {
    if (!this.settings.enabled) {
      this.client = null;
      return;
    }
    this.client = createOpenAiCompatibleClient({
      baseUrl: this.settings.baseUrl,
      model: this.settings.model,
      apiKey: this.settings.apiKey || undefined,
      timeoutMs: this.settings.timeoutMs,
      maxTokens: this.settings.maxTokens,
      temperature: this.settings.temperature,
    });
  }

  private readFile(): StoredSettings | null {
    try {
      if (!fs.existsSync(this.file)) return null;
      return normalizeStored(JSON.parse(fs.readFileSync(this.file, "utf8")));
    } catch (error) {
      console.warn(
        "[llm] 本地 AI 配置读取失败，回退环境变量：",
        error instanceof Error ? error.message : error,
      );
      return null;
    }
  }

  private writeFile(settings: StoredSettings): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(this.file, `${JSON.stringify(settings, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      try {
        fs.chmodSync(this.file, 0o600);
      } catch {
        // Windows 上可能不支持；忽略
      }
    } catch (error) {
      throw new LlmConfigError(
        `保存 AI 配置失败：${error instanceof Error ? error.message : "未知错误"}`,
      );
    }
  }
}

export function createLlmManager(options: { root: string; env?: NodeJS.ProcessEnv }): LlmManager {
  return new LlmManager(options.root, options.env);
}
