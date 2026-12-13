import { useState } from "react";
import { store, useAppState } from "../store";
import { Modal } from "./Modal";

const PRESETS = [
  {
    id: "qwen",
    label: "阿里云百炼 · Qwen3.7-Flash",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen3.7-flash",
  },
  {
    id: "deepseek",
    label: "DeepSeek · V4 Flash",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-v4-flash",
  },
  {
    id: "glm",
    label: "智谱 · GLM-5.3-FlashX",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-5.3-flashx",
  },
  {
    id: "ollama",
    label: "本地 Ollama · Qwen3-8B",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen3:8b",
  },
  { id: "custom", label: "自定义 OpenAI 兼容", baseUrl: "", model: "" },
] as const;

interface FormState {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  clearApiKey: boolean;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
}

const EMPTY_FORM: FormState = {
  enabled: false,
  baseUrl: "",
  model: "",
  apiKey: "",
  clearApiKey: false,
  timeoutMs: 4_000,
  maxTokens: 160,
  temperature: 0.9,
};

function presetOf(baseUrl: string): string {
  return PRESETS.find((preset) => preset.baseUrl && preset.baseUrl === baseUrl)?.id ?? "custom";
}

/**
 * 房主专属 AI 配置：服务端保存，密钥不回传浏览器。
 * 只在大厅显示；游戏里不打断对局。
 */
export function LlmConfigPanel() {
  const state = useAppState();
  const { room, you, llm } = state;
  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState<string>("custom");
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [hint, setHint] = useState("");

  if (!room || !you || room.hostId !== you.id || room.phase !== "lobby" || !llm) return null;

  const status = llm.enabled ? `已启用 · ${llm.model}` : "未启用";

  function openModal() {
    if (!llm) return;
    setPreset(presetOf(llm.baseUrl));
    setForm({
      enabled: llm.enabled,
      baseUrl: llm.baseUrl,
      model: llm.model,
      apiKey: "",
      clearApiKey: false,
      timeoutMs: llm.timeoutMs,
      maxTokens: llm.maxTokens,
      temperature: llm.temperature,
    });
    setHint("");
    setOpen(true);
  }

  function choosePreset(id: string) {
    setPreset(id);
    const next = PRESETS.find((item) => item.id === id);
    if (!next || next.id === "custom") return;
    setForm((prev) => ({ ...prev, baseUrl: next.baseUrl, model: next.model }));
  }

  function save() {
    const baseUrl = form.baseUrl.trim();
    const model = form.model.trim();
    if (form.enabled && (!baseUrl || !model)) {
      setHint("启用 LLM 需要填写 Base URL 和模型");
      return;
    }
    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
      setHint("Base URL 需要以 http:// 或 https:// 开头");
      return;
    }

    store.saveLlmConfig({
      enabled: form.enabled,
      baseUrl,
      model,
      apiKey: form.clearApiKey ? undefined : form.apiKey.trim() || undefined,
      clearApiKey: form.clearApiKey,
      timeoutMs: Number(form.timeoutMs),
      maxTokens: Number(form.maxTokens),
      temperature: Number(form.temperature),
    });
    setOpen(false);
  }

  return (
    <>
      <section className="panel llm-panel">
        <div className="panel-head">
          <h2>AI 电脑</h2>
          <span className={`count${llm.enabled ? " on" : ""}`}>{status}</span>
        </div>
        <p className="setting-hint">
          给「两真一假」的电脑接入大模型。不配置时仍用规则型，不联网；配置保存在本机服务端，对所有房间生效。
        </p>
        <div className="word-add-row">
          <button type="button" className="btn btn-primary btn-mini" onClick={openModal}>
            配置 LLM
          </button>
          <span className="setting-hint">{llm.hasApiKey ? "已保存密钥" : "未保存密钥"}</span>
        </div>
      </section>

      <Modal open={open} title="AI 电脑配置" onClose={() => setOpen(false)} className="llm-modal">
        <div className="llm-form">
          <div className="setting-row">
            <span className="label">启用</span>
            <div className="segmented">
              <button
                type="button"
                className={!form.enabled ? "on" : ""}
                onClick={() => setForm((prev) => ({ ...prev, enabled: false }))}
              >
                关闭
              </button>
              <button
                type="button"
                className={form.enabled ? "on" : ""}
                onClick={() => setForm((prev) => ({ ...prev, enabled: true }))}
              >
                启用
              </button>
            </div>
          </div>

          <label className="setting-block">
            <span className="label">服务商</span>
            <select
              className="input"
              value={preset}
              onChange={(event) => choosePreset(event.target.value)}
            >
              {PRESETS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          <label className="setting-block">
            <span className="label">Base URL</span>
            <input
              className="input"
              value={form.baseUrl}
              spellCheck={false}
              placeholder="https://api.example.com/v1"
              onChange={(event) => setForm((prev) => ({ ...prev, baseUrl: event.target.value }))}
            />
          </label>

          <label className="setting-block">
            <span className="label">模型</span>
            <input
              className="input"
              value={form.model}
              spellCheck={false}
              placeholder="qwen3.7-flash"
              onChange={(event) => setForm((prev) => ({ ...prev, model: event.target.value }))}
            />
          </label>

          <label className="setting-block">
            <span className="label">API Key</span>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={form.apiKey}
              disabled={form.clearApiKey}
              placeholder={llm.hasApiKey ? "已保存，留空不修改" : "sk-..."}
              onChange={(event) => setForm((prev) => ({ ...prev, apiKey: event.target.value }))}
            />
          </label>

          {llm.hasApiKey && (
            <label className="llm-check">
              <input
                type="checkbox"
                checked={form.clearApiKey}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, clearApiKey: event.target.checked }))
                }
              />
              清除已保存的密钥
            </label>
          )}

          <details className="llm-advanced">
            <summary>高级参数</summary>
            <div className="setting-row">
              <span className="label">超时 ms</span>
              <input
                className="input llm-number"
                type="number"
                min={1_000}
                max={15_000}
                step={500}
                value={form.timeoutMs}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, timeoutMs: Number(event.target.value) }))
                }
              />
            </div>
            <div className="setting-row">
              <span className="label">最大 token</span>
              <input
                className="input llm-number"
                type="number"
                min={32}
                max={512}
                step={16}
                value={form.maxTokens}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, maxTokens: Number(event.target.value) }))
                }
              />
            </div>
            <div className="setting-row">
              <span className="label">温度</span>
              <input
                className="input llm-number"
                type="number"
                min={0}
                max={1.5}
                step={0.1}
                value={form.temperature}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, temperature: Number(event.target.value) }))
                }
              />
            </div>
          </details>

          {hint && <p className="setting-hint llm-hint">{hint}</p>}
          <p className="setting-hint">
            保存到本机 <code>.playgo/llm.json</code>；密钥不会回传浏览器，也不会出现在房间状态里。
          </p>

          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={save}>
              保存
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
