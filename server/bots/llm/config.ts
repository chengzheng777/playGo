import { createOpenAiCompatibleClient } from "./openai";
import type { LlmClient } from "./types";

export interface LlmConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
}

function enabled(value: string | undefined): boolean {
  if (!value) return true;
  return !["0", "false", "off", "no"].includes(value.trim().toLowerCase());
}

function intInRange(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function floatInRange(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** 未配置或显式关闭时返回 null；调用方据此完全不发起外部请求 */
export function readLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  if (!enabled(env.PLAYGO_LLM_ENABLED)) return null;

  const baseUrl = env.PLAYGO_LLM_BASE_URL?.trim();
  const model = env.PLAYGO_LLM_MODEL?.trim();
  if (!baseUrl || !model) return null;
  try {
    new URL(baseUrl);
  } catch {
    return null;
  }

  return {
    baseUrl,
    model,
    apiKey: env.PLAYGO_LLM_API_KEY?.trim() || undefined,
    timeoutMs: intInRange(env.PLAYGO_LLM_TIMEOUT_MS, 4_000, 1_000, 15_000),
    maxTokens: intInRange(env.PLAYGO_LLM_MAX_TOKENS, 160, 32, 512),
    temperature: floatInRange(env.PLAYGO_LLM_TEMPERATURE, 0.9, 0, 1.5),
  };
}

export function createLlmFromEnv(env: NodeJS.ProcessEnv = process.env): LlmClient | null {
  const config = readLlmConfig(env);
  if (!config) return null;
  return createOpenAiCompatibleClient(config);
}
