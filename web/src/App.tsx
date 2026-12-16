import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelLeft, SquarePen, FolderOpen, Moon, Settings as SettingsIcon, Sparkles, Sun, Zap } from "lucide-react";
import { api, ApiError } from "./api";
import { applyTheme, loadTheme, resolveTheme, saveTheme } from "./theme";
import type { ThemeMode } from "./theme";

import type { AppState, Generation, GeneratePayload, GenerationProgress, Provider, Quota, UsageSummary } from "./types";
import { IconButton, Toast } from "./ui";
import type { ToastState } from "./ui";
import ProviderRail from "./components/ProviderRail";
import Composer, { type ComposerHandle } from "./components/Composer";
import Results from "./components/Results";
import HistoryRail from "./components/HistoryRail";
import ProviderModal from "./components/ProviderModal";
import SettingsModal from "./components/SettingsModal";
import QuotaBar from "./components/QuotaBar";

type TestInfo = { busy: boolean; ok?: boolean; message?: string; latencyMs?: number; hint?: string };

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [loading, setLoading] = useState(true);
  const [providerId, setProviderId] = useState("");
  const [history, setHistory] = useState<Generation[]>([]);
  const [chat, setChat] = useState(() => sessionStorage.getItem("studio-chat") || crypto.randomUUID());
  const [running, setRunning] = useState("");
  const [panel, setPanel] = useState<"history" | "api" | null>(() => window.innerWidth >= 768 ? "history" : null);
  const [stats, setStats] = useState(false);
  const turns = useMemo(() => history.filter(g => g.chatId === chat), [history, chat]);
  const current = turns[0] || null;
  function openChat(id: string) {
    sessionStorage.setItem("studio-chat", id);
    setChat(id);
    if (window.innerWidth < 768) setPanel(null);
  }
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [stage, setStage] = useState<Extract<GenerationProgress, { type: "stage" }> | null>(null);
  const [preview, setPreview] = useState("");
  const [toast, setToast] = useState<ToastState>(null);
  const [providerModal, setProviderModal] = useState<{ open: boolean; provider: Provider | null }>({ open: false, provider: null });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [testInfo, setTestInfo] = useState<Record<string, TestInfo>>({});
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadTheme());
  const [quota, setQuota] = useState<Quota | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState("");
  const startedRef = useRef(0);

  const provider = useMemo(
    () => (state ? state.providers.find((p) => p.id === providerId) || null : null),
    [state, providerId]
  );

  useEffect(() => {
    applyTheme(themeMode);
  }, [themeMode]);

  useEffect(() => {
    if (themeMode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [themeMode]);

  const changeTheme = useCallback((mode: ThemeMode) => {
    setThemeMode(mode);
    saveTheme(mode);
  }, []);

  const loadUsage = useCallback(async (pid: string, withQuota: boolean, force?: boolean) => {
    if (!pid) {
      setUsage(null);
      setQuota(null);
      return;
    }
    api.usage(pid).then(setUsage).catch(() => {});
    if (!withQuota) return;
    setQuotaLoading(true);
    try {
      const next = await api.quota(pid, !!force);
      setQuota(next);
    } catch (e) {
      setQuota({ available: false, checkedAt: Date.now(), message: "额度查询失败", hint: "检查上游或网络后重试" });
    } finally {
      setQuotaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!providerId) {
      setUsage(null);
      setQuota(null);
      return;
    }
    setQuota(null);
    loadUsage(providerId, true, false);
  }, [providerId, loadUsage]);

  const refresh = useCallback(async () => {
    const [next, hist] = await Promise.all([api.state(), api.generations(200)]);
    setState(next);
    setHistory(hist.generations);
    setProviderId((prev) => {
      if (prev && next.providers.some((p) => p.id === prev)) return prev;
      if (next.settings.defaultProviderId && next.providers.some((p) => p.id === next.settings.defaultProviderId)) {
        return next.settings.defaultProviderId;
      }
      return next.providers.length ? next.providers[0].id : "";
    });
  }, []);

  useEffect(() => {
    refresh()
      .catch((e) => setToast({ kind: "error", message: "无法连接本地服务", hint: e instanceof Error ? e.message : String(e), id: Date.now() }))
      .finally(() => setLoading(false));
  }, [refresh]);

  useEffect(() => {
    if (!busy) {
      setElapsed(0);
      return;
    }
    startedRef.current = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - startedRef.current), 100);
    return () => clearInterval(timer);
  }, [busy]);

  const handleGenerate = useCallback(
    async (payload: Omit<GeneratePayload, "providerId">) => {
      if (!provider) return false;
      setPendingPrompt(payload.prompt);
      sessionStorage.setItem("studio-chat", chat);
      setRunning(chat);
      setStage(null);
      setPreview("");
      setBusy(true);
      try {
        const generation = await api.generate({ ...payload, chatId: chat, providerId: provider.id }, (event) => {
          if (event.type === "stage") setStage(event);
          else if (event.type === "preview") setPreview(event.src);
        });
        setHistory((prev) => [generation, ...prev.filter((item) => item.id !== generation.id)]);
        loadUsage(provider.id, true, false);
        setPendingPrompt("");
        return true;
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(e instanceof Error ? e.message : String(e), "", 0);
        if (err.generation) {
          const failed = err.generation;
          setHistory(prev => [failed, ...prev.filter(g => g.id !== failed.id)]);
          setPendingPrompt("");
        }
        setToast({ kind: "error", message: err.message, hint: err.hint, id: Date.now() });
        loadUsage(provider.id, false);
        return false;
      } finally {
        setPendingPrompt("");
        setBusy(false);
        setPreview("");
      }
    },
    [provider, loadUsage, chat]
  );

  const handleTest = useCallback(
    async (deep: boolean, target = provider) => {
      if (!target) return;
      const id = target.id;
      setTestInfo((prev) => Object.assign({}, prev, { [id]: { busy: true } }));
      try {
        const res = await api.testProvider(id, deep);
        setTestInfo((prev) =>
          Object.assign({}, prev, {
            [id]: { busy: false, ok: res.ok, message: res.message, latencyMs: res.latencyMs, hint: res.hint }
          })
        );
        setToast({
          kind: res.ok ? "ok" : "error",
          message: (res.ok ? "连接正常 · " : "") + res.message,
          hint: res.hint || (res.unknown ? "可以用「深度测试」再确认一次" : ""),
          id: Date.now()
        });
        const next = await api.state();
        setState(next);
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(String(e), "", 0);
        setTestInfo((prev) => Object.assign({}, prev, { [id]: { busy: false, ok: false, message: err.message, hint: err.hint } }));
        setToast({ kind: "error", message: err.message, hint: err.hint, id: Date.now() });
      }
    },
    [provider]
  );

  const handleDeleteProvider = useCallback(
    async (target: Provider) => {
      if (!window.confirm("删除 Provider「" + target.name + "」？本地加密保存的 Key 也会一起删除。")) return;
      await api.deleteProvider(target.id);
      await refresh();
    },
    [refresh]
  );

  const handleDeleteGeneration = useCallback(async (gen: Generation) => {
    if (!window.confirm("删除这条消息及其图片？")) return;
    await api.deleteGeneration(gen.id);
    setHistory((prev) => prev.filter((item) => item.id !== gen.id));
  }, []);

  if (loading || !state) {
    return (
      <div className="flex h-full items-center justify-center bg-app">
        <div className="flex items-center gap-2 text-[13px] text-dim">
          <Sparkles className="h-4 w-4 animate-pulse text-accent" />
          正在启动本地工作台…
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-app">
      {panel && <>
        <button aria-label="关闭侧栏" onClick={() => setPanel(null)} className="fixed inset-0 z-40 bg-black/40 md:hidden" />
        <div className="fixed inset-y-0 left-0 z-50 flex md:static md:z-auto">
          {panel === "history" ? <HistoryRail generations={history} active={chat} onOpen={openChat} /> : (
        <ProviderRail
          providers={state.providers}
          activeId={providerId}
          testInfo={testInfo}
          onSelect={id => { setProviderId(id); setPanel(null); }}
          onAdd={() => setProviderModal({ open: true, provider: null })}
          onEdit={(p) => setProviderModal({ open: true, provider: p })}
          onDelete={handleDeleteProvider}
          onTest={(p) => {
            setProviderId(p.id);
            handleTest(false, p);
          }}
        />


          )}
        </div>
      </>}
      <main className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-1 px-2 sm:px-4">
        <IconButton title="对话列表" onClick={() => setPanel(panel === "history" ? null : "history")}><PanelLeft size={18}/></IconButton>
        <IconButton title="新建对话" onClick={() => openChat(crypto.randomUUID())}><SquarePen size={17}/></IconButton>
        <h1 className="ml-2 hidden truncate text-sm font-semibold text-ink sm:block">GPT Image Studio</h1>
        <div className="ml-auto flex min-w-0 items-center gap-0.5">
          <button title="管理 API 提供方" className="max-w-40 truncate rounded-lg px-2 py-2 text-xs text-accent hover:bg-panel" onClick={() => setPanel(panel === "api" ? null : "api")}>{provider?.name || "配置 API"} ▾</button>
          <button className="shrink-0 p-1 text-xs text-dim" onClick={() => setStats(!stats)}>用量</button>
          <IconButton title="测试连接" onClick={() => handleTest(false)} disabled={!provider || testInfo[providerId]?.busy}><Zap size={16}/></IconButton>
          <IconButton
            title="打开图片目录"
            onClick={() => {
              api.reveal().catch(() => setToast({ kind: "error", message: "无法打开目录", id: Date.now() }));
            }}
          >
            <FolderOpen className="h-4 w-4" />
          </IconButton>
          <IconButton
            title={resolveTheme(themeMode) === "dark" ? "切换到浅色主题" : "切换到深色主题"}
            onClick={() => changeTheme(resolveTheme(themeMode) === "dark" ? "light" : "dark")}
          >
            {resolveTheme(themeMode) === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </IconButton>
          <IconButton title="设置" onClick={() => setSettingsOpen(true)}>
            <SettingsIcon className="h-4 w-4" />
          </IconButton>
        </div>
      </header>

      {stats && <div className="shrink-0 overflow-x-auto"><div className="min-w-[960px]"><QuotaBar
        provider={provider}
        quota={quota}
        quotaLoading={quotaLoading}
        usage={usage}
        lastGeneration={current}
        onRefresh={() => {
          if (provider) loadUsage(provider.id, true, true);
        }}
      /></div></div>}

      <Results key={chat} generations={turns} onDelete={handleDeleteGeneration}
        pendingPrompt={running === chat ? pendingPrompt : ""}
        progress={busy && running === chat ? { stage, preview, elapsed } : null}
        onReference={(url) => composerRef.current?.reference(url)} />
            <Composer key={"input-" + chat}
              composerRef={composerRef}
              provider={provider}
              presets={state.presets}
              sizePresets={state.sizePresets}
              busy={busy}
              elapsed={elapsed}
              testInfo={provider ? testInfo[provider.id] : undefined}
              onGenerate={handleGenerate}
            />

      </main>
      <ProviderModal
        open={providerModal.open}
        provider={providerModal.provider}
        presets={state.presets}
        onClose={() => setProviderModal({ open: false, provider: null })}
        onSaved={async (saved) => {
          setProviderModal({ open: false, provider: null });
          await refresh();
          setProviderId(saved.id);
          loadUsage(saved.id, true, true);
        }}
      />

      <SettingsModal
        open={settingsOpen}
        state={state}
        themeMode={themeMode}
        onThemeChange={changeTheme}
        onClose={() => setSettingsOpen(false)}
        onSaved={async () => {
          await refresh();
          setSettingsOpen(false);
        }}
        onToast={setToast}
      />

      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
