import type { LlmClient, LlmRequest, LlmResponse } from "./types";

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
  /** 测试注入；生产默认用全局 fetch */
  fetchImpl?: typeof fetch;
}

interface ChatCompletionResponse {
  model?: string;
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * 最小 OpenAI 兼容客户端：DeepSeek / Qwen / GLM / Ollama / vLLM 都走这套。
 * 不做流式、不做重试；失败由调用方回退到规则型电脑。
 */
export function createOpenAiCompatibleClient(config: OpenAiCompatibleConfig): LlmClient {
  const fetchImpl = config.fetchImpl ?? fetch;
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;

  return {
    model: config.model,
    async complete(request: LlmRequest): Promise<LlmResponse> {
      const timeoutMs = request.timeoutMs ?? config.timeoutMs;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      timer.unref?.();

      try {
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;

        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: config.model,
            messages: request.messages,
            max_tokens: request.maxTokens ?? config.maxTokens,
            temperature: request.temperature ?? config.temperature,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const body = await response.text().catch(() => "");
          throw new Error(`LLM HTTP ${response.status}${body ? `: ${body.slice(0, 160)}` : ""}`);
        }

        const data = (await response.json()) as ChatCompletionResponse;
        const text = data.choices?.[0]?.message?.content;
        if (typeof text !== "string" || text.trim() === "") {
          throw new Error("LLM 返回空内容");
        }

        return {
          text: text.trim(),
          model: data.model ?? config.model,
          usage: data.usage
            ? {
                promptTokens: data.usage.prompt_tokens,
                completionTokens: data.usage.completion_tokens,
              }
            : undefined,
        };
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          throw new Error(`LLM 请求超时（${timeoutMs}ms）`);
        }
        if (error instanceof Error && config.apiKey) {
          // 避免某些服务的错误体回显密钥
          throw new Error(error.message.replaceAll(config.apiKey, "[redacted]"));
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
