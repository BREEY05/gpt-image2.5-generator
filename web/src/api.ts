import type { AppState, Generation, GeneratePayload, GenerationProgress, Provider, Quota, Settings, UsageSummary } from "./types";

export class ApiError extends Error {
  hint: string;
  status: number;
  generation?: Generation;
  constructor(message: string, hint: string, status: number, generation?: Generation) {
    super(message);
    this.name = "ApiError";
    this.hint = hint;
    this.status = status;
    this.generation = generation;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const res = await fetch(path, Object.assign({}, init, { headers: Object.assign(headers, (init && init.headers) || {}) }));
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (e) {
    data = null;
  }
  if (!res.ok) {
    const message = data && data.error && data.error.message ? data.error.message : "请求失败（HTTP " + res.status + "）";
    const hint = data && data.error && data.error.hint ? data.error.hint : "";
    throw new ApiError(message, hint, res.status);
  }
  return data as T;
}

type GenerationResult = {
  type: "result";
  status: number;
  generation?: Generation;
  error?: { message: string; hint?: string };
};

async function generate(payload: GeneratePayload, onProgress: (event: GenerationProgress) => void): Promise<Generation> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify(payload)
  });
  // Validation errors and responses from an older local server are JSON.
  if (!res.headers.get("content-type")?.includes("application/x-ndjson") || !res.body) {
    const data = await res.json().catch(() => null);
    if (res.ok && data?.generation) return data.generation;
    throw new ApiError(data?.error?.message || "生成请求失败（HTTP " + res.status + "）", data?.error?.hint || "", res.status, data?.generation);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      let newline = pending.indexOf("\n");
      while (newline !== -1) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        newline = pending.indexOf("\n");
        if (!line.trim()) continue;
        const event: GenerationProgress | GenerationResult = JSON.parse(line);
        if (event.type === "result") {
          if (event.error) throw new ApiError(event.error.message, event.error.hint || "", event.status, event.generation);
          if (event.generation) return event.generation;
          break;
        }
        onProgress(event);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  throw new ApiError("生成连接已断开", "若上游已经完成，可在历史记录中查看结果。", 0);
}

export const api = {
  state: () => request<AppState>("/api/state"),

  createProvider: (body: { name: string; baseUrl: string; authStyle: string; apiKey: string; model: string }) =>
    request<{ provider: Provider }>("/api/providers", { method: "POST", body: JSON.stringify(body) }),

  updateProvider: (id: string, body: Record<string, unknown>) =>
    request<{ provider: Provider }>("/api/providers/" + id, { method: "PATCH", body: JSON.stringify(body) }),

  deleteProvider: (id: string) => request<{ ok: boolean }>("/api/providers/" + id, { method: "DELETE" }),

  testProvider: (id: string, deep: boolean, model?: string) =>
    request<{ ok: boolean; mode: string; latencyMs: number; message: string; hint?: string; unknown?: boolean; models?: { id: string }[] }>(
      "/api/providers/" + id + "/test",
      { method: "POST", body: JSON.stringify({ deep, model }) }
    ),

  models: (id: string) => request<{ models: { id: string }[]; total: number }>("/api/providers/" + id + "/models"),

  quota: (id: string, force?: boolean) =>
    request<Quota>("/api/providers/" + id + "/quota" + (force ? "?force=1" : "")),

  usage: (providerId: string) => request<UsageSummary>("/api/usage?providerId=" + encodeURIComponent(providerId)),

  generate,

  generations: (limit: number) => request<{ generations: Generation[] }>("/api/generations?limit=" + limit),

  deleteGeneration: (id: string) => request<{ ok: boolean }>("/api/generations/" + id, { method: "DELETE" }),

  saveSettings: (patch: Partial<Settings>) =>
    request<{ settings: Settings }>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }),

  reveal: () => request<{ ok: boolean; dir: string }>("/api/reveal", { method: "POST" })
};
