import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createLlmManager, LlmConfigError } from "../server/bots/llm";

const dirs: string[] = [];

function tempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "playgo-llm-"));
  dirs.push(dir);
  return dir;
}

function storedFile(root: string): string {
  return path.join(root, ".playgo", "llm.json");
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("服务端 AI 配置", () => {
  it("没有任何配置时关闭，且不创建文件", () => {
    const root = tempRoot();
    const manager = createLlmManager({ root, env: {} });

    expect(manager.enabled).toBe(false);
    expect(manager.getClient()).toBeNull();
    expect(manager.publicSettings()).toMatchObject({
      enabled: false,
      baseUrl: "",
      model: "",
      hasApiKey: false,
    });
    expect(fs.existsSync(storedFile(root))).toBe(false);
  });

  it("没有网页配置时使用环境变量", () => {
    const manager = createLlmManager({
      root: tempRoot(),
      env: {
        PLAYGO_LLM_BASE_URL: "https://api.example.com/v1",
        PLAYGO_LLM_MODEL: "fast-model",
        PLAYGO_LLM_API_KEY: "sk-env",
      },
    });

    expect(manager.enabled).toBe(true);
    expect(manager.model).toBe("fast-model");
    expect(manager.getClient()?.model).toBe("fast-model");
    expect(manager.publicSettings().hasApiKey).toBe(true);
  });

  it("网页保存后持久化，且公开配置不含密钥", () => {
    const root = tempRoot();
    const manager = createLlmManager({ root, env: {} });
    const publicSettings = manager.update({
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      model: "fast-model",
      apiKey: "sk-secret",
    });

    expect(publicSettings).toMatchObject({
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      model: "fast-model",
      hasApiKey: true,
    });
    expect(JSON.stringify(publicSettings)).not.toContain("sk-secret");
    expect(manager.getClient()?.model).toBe("fast-model");

    const saved = JSON.parse(fs.readFileSync(storedFile(root), "utf8")) as Record<string, unknown>;
    expect(saved).toMatchObject({
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      model: "fast-model",
      apiKey: "sk-secret",
    });

    const reloaded = createLlmManager({ root, env: {} });
    expect(reloaded.enabled).toBe(true);
    expect(reloaded.model).toBe("fast-model");
    expect(reloaded.publicSettings().hasApiKey).toBe(true);
  });

  it("密钥留空时保留旧值，clearApiKey 才清除", () => {
    const root = tempRoot();
    const manager = createLlmManager({ root, env: {} });
    manager.update({
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      model: "m1",
      apiKey: "sk-old",
    });

    const kept = manager.update({
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      model: "m2",
      apiKey: "   ",
    });
    expect(kept.model).toBe("m2");
    expect(kept.hasApiKey).toBe(true);

    const cleared = manager.update({
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      model: "m2",
      clearApiKey: true,
    });
    expect(cleared.hasApiKey).toBe(false);
  });

  it("文件配置优先于环境变量；关闭状态也会覆盖", () => {
    const root = tempRoot();
    const manager = createLlmManager({ root, env: {} });
    manager.update({
      enabled: false,
      baseUrl: "https://file.example.com/v1",
      model: "file-model",
    });

    const reloaded = createLlmManager({
      root,
      env: {
        PLAYGO_LLM_BASE_URL: "https://env.example.com/v1",
        PLAYGO_LLM_MODEL: "env-model",
        PLAYGO_LLM_API_KEY: "sk-env",
      },
    });
    expect(reloaded.enabled).toBe(false);
    expect(reloaded.model).toBe("file-model");
  });

  it("启用时缺少地址/模型或地址非法会拒绝保存", () => {
    const root = tempRoot();
    const manager = createLlmManager({ root, env: {} });

    expect(() => manager.update({ enabled: true, baseUrl: "", model: "m" })).toThrow(
      LlmConfigError,
    );
    expect(() =>
      manager.update({ enabled: true, baseUrl: "https://api.example.com/v1", model: "" }),
    ).toThrow(LlmConfigError);
    expect(() => manager.update({ enabled: true, baseUrl: "not a url", model: "m" })).toThrow(
      LlmConfigError,
    );
    expect(fs.existsSync(storedFile(root))).toBe(false);
  });

  it("高级参数会夹紧到安全范围", () => {
    const root = tempRoot();
    const manager = createLlmManager({ root, env: {} });
    manager.update({
      enabled: false,
      baseUrl: "",
      model: "",
      timeoutMs: 10,
      maxTokens: 9_999,
      temperature: 9,
    });
    expect(manager.publicSettings()).toMatchObject({
      timeoutMs: 1_000,
      maxTokens: 512,
      temperature: 1.5,
    });
  });
});
