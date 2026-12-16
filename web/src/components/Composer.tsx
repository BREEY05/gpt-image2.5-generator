import { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ImagePlus, SlidersHorizontal, Sparkles, Trash2, Wand2, X, Zap } from "lucide-react";
import { api } from "../api";
import type { Caps, GeneratePayload, Params, Provider } from "../types";
import { capsForModel, formatMs } from "../types";
import { Button, Field, Select, StatusDot, TextArea, TextInput, cn } from "../ui";

type TestInfo = { busy: boolean; ok?: boolean; message?: string; latencyMs?: number; hint?: string };

const TEMPLATES = [
  {
    label: "产品图",
    text: "A premium product photo of a matte black wireless headphone on a soft gradient background, studio softbox lighting, subtle reflection, ultra sharp, 85mm lens, commercial advertising style"
  },
  {
    label: "插画",
    text: "A cozy reading nook by a rainy window, warm lamp light, muted teal and amber palette, painterly illustration, soft grain"
  },
  {
    label: "海报",
    text: "Minimal Swiss-style poster with bold geometric shapes, high contrast, generous negative space, limited palette of cream and deep red"
  },
  {
    label: "头像",
    text: "A friendly stylized portrait avatar, clean vector-like shading, centered composition, pastel background"
  },
  {
    label: "建筑",
    text: "A brutalist concrete museum at dusk, long shadows, dramatic sky, architectural photography, wide angle"
  }
];

const QUALITY_LABELS: Record<string, string> = {
  low: "低 · 快且省",
  medium: "中 · 平衡",
  high: "高 · 细节更好",
  xhigh: "极高",
  max: "最高",
  auto: "自动"
};

const COMPLEXITY_LABELS: Record<string, string> = {
  auto: "跟随模型默认",
  low: "低 · 规划更少",
  medium: "中",
  high: "高 · 更慢更准"
};

const FORMAT_LABELS: Record<string, string> = {
  png: "PNG",
  jpeg: "JPEG",
  webp: "WebP",
  gif: "GIF 动图",
  svg: "SVG 矢量"
};

const MAX_IMAGES = 16;
const MAX_REFERENCE_BYTES = 20 * 1024 * 1024;
const SAFE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export type ComposerHandle = { reference: (url: string) => void };

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

export default function Composer(props: {
  provider: Provider | null;
  presets: Caps[];
  sizePresets: string[];
  busy: boolean;
  elapsed: number;
  testInfo?: TestInfo;
  onGenerate: (payload: Omit<GeneratePayload, "providerId">) => Promise<boolean>;
  composerRef: React.RefObject<ComposerHandle | null>;
}) {
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<"generate" | "edit">("generate");
  const [model, setModel] = useState("");
  const [size, setSize] = useState("1024x1024");
  const [quality, setQuality] = useState("medium");
  const [n, setN] = useState(1);
  const [format, setFormat] = useState("png");
  const [background, setBackground] = useState("auto");
  const [compression, setCompression] = useState(90);
  const [moderation, setModeration] = useState("auto");
  const [advanced, setAdvanced] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [advancedError, setAdvancedError] = useState<string | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [mask, setMask] = useState<string | null>(null);
  const [markup, setMarkup] = useState<string | null>(null);
  const [complexity, setComplexity] = useState("auto");
  const [frameCount, setFrameCount] = useState(9);
  const [frameDuration, setFrameDuration] = useState(200);
  const [dragging, setDragging] = useState(false);
  const [pendingReferences, setPendingReferences] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setShowSettings(false); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const imageInput = useRef<HTMLInputElement | null>(null);
  const maskInput = useRef<HTMLInputElement | null>(null);
  const markupInput = useRef<HTMLInputElement | null>(null);

  async function addReferenceUrl(url: string) {
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.origin !== window.location.origin || !parsed.pathname.startsWith("/files/") || parsed.username || parsed.password) throw new Error("只支持本地历史记录中的图片引用（/files/）");
      setPendingReferences((count) => count + 1);
      const response = await fetch(parsed.href, { credentials: "same-origin" });
      if (!response.ok) throw new Error("无法读取这张历史图片（HTTP " + response.status + "）");
      const blob = await response.blob();
      const type = (blob.type || response.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (SAFE_IMAGE_TYPES.indexOf(type) === -1) throw new Error("不支持此图片格式，请使用 PNG、JPEG 或 WebP");
      if (!blob.size || blob.size > MAX_REFERENCE_BYTES) throw new Error("图片为空或超过 20 MB，无法添加为参考图");
      const file = new File([blob], "history-reference", { type });
      await addImages([file]);
    } catch (error) {
      setAdvancedError(error instanceof Error ? error.message : "无法添加这张参考图");
    } finally {
      setPendingReferences((count) => Math.max(0, count - 1));
    }
  }

  useImperativeHandle(props.composerRef, () => ({ reference: (url: string) => { void addReferenceUrl(url); } }), []);

  const caps = useMemo(() => capsForModel(props.presets, model), [props.presets, model]);

  useEffect(() => {
    const p = props.provider;
    if (!p) {
      setModel("");
      return;
    }
    setModel(p.model || (props.presets[0] ? props.presets[0].id : ""));
    setModels([]);
  }, [props.provider ? props.provider.id : "", props.presets]);

  useEffect(() => {
    if (!caps) return;
    if (caps.quality.indexOf(quality) === -1) {
      setQuality(caps.quality.indexOf("medium") !== -1 ? "medium" : caps.quality[0]);
    }
    if (caps.maxN < n) setN(1);
    if (!caps.background && background === "transparent") setBackground("auto");
    if (caps.customSize === false) {
      const allowed = ["1024x1024", "1536x1024", "1024x1536"];
      if (allowed.indexOf(size) === -1) setSize("1024x1024");
    }
    if (caps.formats.indexOf(format) === -1) setFormat("png");
  }, [caps]);

  useEffect(() => {
    // 格式切换时把不再适用的参数收回来：GIF 无遮罩、GIF/SVG 只能 1 张、SVG 无压缩
    if (format === "gif" || format === "svg") {
      setN(1);
      if (mask) setMask(null);
      setBackground("auto");
    }
    if (format === "gif" && markup) setMarkup(null);
    if (!caps.complexity) setComplexity("auto");
  }, [format, caps.complexity]);

  const fixedSizes = ["1024x1024", "1536x1024", "1024x1536"];
  const visibleSizes = caps.customSize ? props.sizePresets : fixedSizes;
  const dims = size.split("x");
  const width = Number(dims[0]) || 1024;
  const height = Number(dims[1]) || 1024;

  async function pullModels() {
    if (!props.provider) return;
    setLoadingModels(true);
    try {
      const res = await api.models(props.provider.id);
      const ids = res.models.map((m) => m.id);
      setModels(ids);
      if (model && ids.length && ids.indexOf(model) === -1) {
        const others = ids.filter((id) => /image/i.test(id)).slice(0, 6);
        setAdvancedError(
          "站点模型列表里没有“" + model + "”，当前账号 / 分组可能没开通它" +
            (others.length ? "；可用：" + others.join("、") : "")
        );
      }
    } catch (e) {
      setAdvancedError(e instanceof Error ? e.message : "拉取模型失败");
    } finally {
      setLoadingModels(false);
    }
  }

  async function addImages(list: FileList | File[] | null | undefined) {
    if (!list) return;
    const files = Array.from(list);
    const unsupported = files.find((file) => SAFE_IMAGE_TYPES.indexOf(file.type.toLowerCase()) === -1);
    if (unsupported) {
      setAdvancedError("不支持“" + unsupported.name + "”的格式，请使用 PNG、JPEG 或 WebP");
      return;
    }
    const oversized = files.find((file) => file.size > MAX_REFERENCE_BYTES || file.size === 0);
    if (oversized) {
      setAdvancedError("“" + oversized.name + "”为空或超过 20 MB");
      return;
    }
    const picked = files;
    if (!picked.length) return;
    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      setAdvancedError("最多 " + MAX_IMAGES + " 张参考图，请先移除一些");
      return;
    }
    setPendingReferences((count) => count + 1);
    try {
      const urls = await Promise.all(picked.slice(0, room).map(fileToDataUrl));
      setMode("edit");
      setImages((prev) => prev.concat(urls).slice(0, MAX_IMAGES));
      setAdvancedError(picked.length > room ? "最多 " + MAX_IMAGES + " 张参考图，多余的已忽略" : null);
    } catch (e) {
      setAdvancedError("图片读取失败，请换一张试试");
    } finally {
      setPendingReferences((count) => Math.max(0, count - 1));
    }
  }

  function removeImage(index: number) {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }

  function moveToFirst(index: number) {
    setImages((prev) => {
      const next = prev.slice();
      const picked = next.splice(index, 1);
      return picked.concat(next);
    });
  }

  async function submit() {
    if (!props.provider || !prompt.trim() || props.busy || submitting || pendingReferences > 0) return;
    let extra: Record<string, unknown> | undefined;
    if (advanced.trim()) {
      try {
        const parsed = JSON.parse(advanced);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) extra = parsed as Record<string, unknown>;
        else {
          setAdvancedError("高级参数必须是一个 JSON 对象");
          return;
        }
      } catch (e) {
        setAdvancedError("高级参数不是合法 JSON");
        return;
      }
    }
    if (mode === "edit" && !images.length) {
      setAdvancedError("编辑模式需要先添加参考图");
      return;
    }
    if (mode === "edit" && mask && markup) {
      setAdvancedError("遮罩与标记图层不能同时使用，二选一即可");
      return;
    }
    if (format === "gif" && (frameCount < 2 || frameCount > 16)) {
      setAdvancedError("GIF 帧数需在 2–16 之间");
      return;
    }
    setAdvancedError(null);
    const params: Params = {
      model: model.trim(),
      size,
      quality,
      n: format === "gif" || format === "svg" ? 1 : n,
      output_format: format,
      background: format === "gif" || format === "svg" ? "auto" : background,
      output_compression: compression,
      moderation,
      complexity,
      ...(format === "gif" ? { frame_count: frameCount, frame_duration_ms: frameDuration } : {}),
      ...(extra ? { extra } : {})
    };
    setShowSettings(false);
    setSubmitting(true);
    setPrompt("");
    try {
      const success = await props.onGenerate({
        prompt: prompt.trim(),
        mode,
        params,
        images: mode === "edit" && images.length ? images : undefined,
        mask: mode === "edit" && mask && !markup ? mask : undefined,
        markup: mode === "edit" && markup && !mask ? markup : undefined
      });
      if (!success) setPrompt(next => next || prompt);
      if (success) {
        setImages([]);
        setMask(null);
        setMarkup(null);
      }
    } catch (error) {
      setAdvancedError(error instanceof Error ? error.message : "生成失败，请检查设置后重试");
    } finally {
      setSubmitting(false);
    }
  }

  const options = Array.from(new Set([...(props.presets || []).map((p) => p.id), ...models, model].filter(Boolean)));
  const oneShotFormat = format === "gif" || format === "svg";
  const effectiveMaxN = oneShotFormat ? 1 : caps.maxN;
  const effectiveN = oneShotFormat ? 1 : n;
  const canGenerate = !!props.provider && !!prompt.trim() && !props.busy && !submitting && pendingReferences === 0 && (mode !== "edit" || images.length > 0);

  return (
    <section
      onDragOver={(e) => { if (Array.from(e.dataTransfer.types).some((type) => type === "Files" || type === "application/x-studio-image")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); const custom = e.dataTransfer.getData("application/x-studio-image"); if (custom) void addReferenceUrl(custom); else if (e.dataTransfer.files.length) void addImages(e.dataTransfer.files); }}
      className={cn("relative mx-auto mb-3 flex max-h-[46dvh] min-h-0 w-[calc(100%-24px)] max-w-[768px] shrink-0 flex-col rounded-3xl border border-line2 bg-panel shadow-sm focus-within:border-line-strong", dragging && "ring-2 ring-inset ring-violet-500/60")}
    >
      <div className="mx-auto min-h-0 w-full max-w-[768px] space-y-2 overflow-y-auto px-4 pt-3">
        <div>
          <textarea autoFocus aria-label="图片提示词"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.keyCode !== 229 && !e.shiftKey && e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder="描述你想要的画面…… 例如：一只橘猫坐在窗台上看雨，柔和自然光，胶片质感，浅景深"
            className="block w-full resize-none bg-transparent text-[15px] leading-6 text-ink outline-none [field-sizing:content] min-h-9 max-h-[18dvh]"
          />
          <div className="mt-1.5 hidden items-center justify-between sm:flex">
            <div className="flex flex-wrap gap-1">
              {TEMPLATES.map((t) => (
                <button
                  key={t.label}
                  onClick={() => setPrompt((prev) => (prev.trim() ? prev.trim() + "，" + t.text : t.text))}
                  className="rounded-md border border-line2 px-1.5 py-0.5 text-[10.5px] text-dim transition hover:border-violet-500/40 hover:text-soft"
                >
                  {t.label}
                </button>
              ))}
            </div>
            <span className="text-[10.5px] text-faint">{prompt.length} 字 · Shift+Enter 换行</span>
          </div>
        </div>

        {mode === "edit" ? (
          <div>
            <div
              onDragOver={(e) => {
                if (Array.from(e.dataTransfer.types).indexOf("Files") !== -1) {
                  e.preventDefault();
                  setDragging(true);
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                addImages(e.dataTransfer.files);
              }}
              data-dropzone="reference"
              className={cn(
                "rounded-xl border border-dashed p-2 transition",
                dragging ? "border-violet-500/70 bg-violet-500/10" : "border-line2 bg-surface"
              )}
            >
              <div className="grid grid-cols-3 gap-2">
                {images.map((src, index) => (
                  <div key={index} className="group relative aspect-square overflow-hidden rounded-lg border border-line2 bg-app">
                    <img src={src} alt={"参考图 " + (index + 1)} className="h-full w-full object-cover" />
                    {index === 0 ? (
                      <span className="absolute left-1 top-1 rounded bg-violet-500/85 px-1 py-0.5 text-[9px] leading-none text-white">首图</span>
                    ) : null}
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-black/60 py-1 opacity-0 transition group-hover:opacity-100">
                      {index > 0 ? (
                        <button title="设为首图" onClick={() => moveToFirst(index)} className="text-[10px] text-white/85 hover:text-white">
                          ⇤ 首图
                        </button>
                      ) : null}
                      <button title="移除这张" onClick={() => removeImage(index)} className="text-white/85 hover:text-white">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {images.length < MAX_IMAGES ? (
                  <button
                    onClick={() => imageInput.current && imageInput.current.click()}
                    className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line2 text-[10.5px] text-dim transition hover:border-violet-500/50 hover:text-soft"
                  >
                    <ImagePlus className="h-4 w-4" />
                    {images.length ? "再加一张" : "添加参考图"}
                  </button>
                ) : null}
              </div>
              <p className="mt-2 text-[10.5px] leading-relaxed text-faint">
                拖入图片或点击添加，最多 {MAX_IMAGES} 张；第一张是主图。
              </p>
            </div>
            {format !== "gif" ? (
              <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-app px-2 py-1.5">
                <button
                  onClick={() => maskInput.current && maskInput.current.click()}
                  className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-dashed border-line2 bg-surface"
                >
                  {mask ? (
                    <img src={mask} alt="遮罩" className="h-full w-full object-cover" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5 text-dim" />
                  )}
                </button>
                <div className="min-w-0 flex-1 text-[10.5px] leading-tight text-faint">
                  {mask ? "遮罩已选择，只作用于首图" : "遮罩（可选）：透明区域＝要修改的地方，仅对首图生效"}
                </div>
                {mask ? (
                  <button onClick={() => setMask(null)} className="shrink-0 text-[10.5px] text-danger hover:underline">
                    移除
                  </button>
                ) : null}
              </div>
            ) : null}
            {format !== "gif" && caps.markup !== false ? (
              <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-app px-2 py-1.5">
                <button
                  onClick={() => {
                    if (mask) return;
                    if (markupInput.current) markupInput.current.click();
                  }}
                  disabled={!!mask}
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-dashed border-line2 bg-surface",
                    mask ? "cursor-not-allowed opacity-40" : ""
                  )}
                >
                  {markup ? (
                    <img src={markup} alt="标记图层" className="h-full w-full object-cover" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5 text-dim" />
                  )}
                </button>
                <div className="min-w-0 flex-1 text-[10.5px] leading-tight text-faint">
                  {markup
                    ? "标记图层已选择：透明 PNG 叠在首图上引导修改"
                    : mask
                      ? "已选遮罩，标记图层不可用（二选一）"
                      : "标记图层（可选）：透明 PNG，尺寸与首图一致"}
                </div>
                {markup ? (
                  <button onClick={() => setMarkup(null)} className="shrink-0 text-[10.5px] text-danger hover:underline">
                    移除
                  </button>
                ) : null}
              </div>
            ) : null}
            <input
              ref={imageInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="hidden"
              onChange={(e) => {
                addImages(e.target.files);
                e.target.value = "";
              }}
            />
            <input
              ref={maskInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files && e.target.files[0];
                if (file) fileToDataUrl(file).then(setMask).catch(() => setAdvancedError("遮罩读取失败"));
                e.target.value = "";
              }}
            />
            <input
              ref={markupInput}
              type="file"
              accept="image/png"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files && e.target.files[0];
                if (file) fileToDataUrl(file).then(setMarkup).catch(() => setAdvancedError("标记图层读取失败"));
                e.target.value = "";
              }}
            />
          </div>
        ) : null}


      </div>

      {showSettings && <button className="fixed inset-0 z-20" aria-label="收起参数" onClick={() => setShowSettings(false)} />}
      {showSettings ? (
        <div className="absolute bottom-[56px] left-0 right-0 z-30 px-3">
          <div className="mx-auto max-h-[54vh] w-full max-w-[768px] overflow-y-auto rounded-2xl border border-line-strong bg-elevated p-3 shadow-2xl shadow-black/60">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-[11.5px] font-medium text-soft">生成参数</span>
              <button type="button" onClick={() => setShowSettings(false)} className="rounded-md p-1 text-dim transition hover:bg-surface hover:text-soft" aria-label="关闭参数面板">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-4">
            <Field label="模型" hint={caps.note || ""}>
              <div className="mb-2 flex flex-wrap gap-1.5" aria-label="GPT-Image-2.6 快选">
                {(["flare", "sunburst"] as const).map((variant) => {
                  const id = "gpt-image-2.6-" + variant;
                  return <Button key={id} type="button" size="sm" variant={model === id ? "primary" : "outline"}
                    aria-pressed={model === id} onClick={() => setModel(id)}>
                    2.6 {variant === "flare" ? "Flare · 速度优先" : "Sunburst · 细节优先"}
                  </Button>;
                })}
              </div>
              <div className="flex gap-2">
                <TextInput
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  list="composer-model-options"
                  placeholder="gpt-image-1"
                  className="font-mono text-[12px]"
                />
                <datalist id="composer-model-options">
                  {options.map((id) => (
                    <option key={id} value={id} />
                  ))}
                </datalist>
                <Button
                  size="sm"
                  variant="outline"
                  loading={loadingModels}
                  onClick={pullModels}
                  disabled={!props.provider}
                  className="shrink-0 whitespace-nowrap px-3"
                >
                  拉取
                </Button>
              </div>
            </Field>

            <Field label="尺寸" hint={caps.customSize ? "可自定义 宽x高，16 的倍数" : "该模型使用固定尺寸"}>
              <div className="flex flex-wrap gap-1.5">
                {visibleSizes.map((s) => (
                  <button
                    key={s}
                    onClick={() => setSize(s)}
                    className={cn(
                      "rounded-md border px-2 py-1 text-[11.5px] transition",
                      size === s
                        ? "border-violet-500/50 bg-violet-500/15 text-accent"
                        : "border-line2 text-muted hover:border-line-strong hover:text-soft"
                    )}
                  >
                    {s}
                  </button>
                ))}
              </div>
              {caps.customSize ? (
                <div className="mt-2 flex items-center gap-2">
                  <TextInput
                    type="number"
                    value={width}
                    onChange={(e) => setSize(Math.max(16, Number(e.target.value) || 16) + "x" + height)}
                    className="h-8 w-[92px] text-[12px]"
                  />
                  <span className="text-faint">x</span>
                  <TextInput
                    type="number"
                    value={height}
                    onChange={(e) => setSize(width + "x" + Math.max(16, Number(e.target.value) || 16))}
                    className="h-8 w-[92px] text-[12px]"
                  />
                  <span className="shrink-0 text-[10.5px] text-faint">16 的倍数</span>
                </div>
              ) : null}
            </Field>

            <div className="grid grid-cols-2 gap-2.5">
              <Field label="画质">
                <Select value={quality} onChange={(e) => setQuality(e.target.value)}>
                  {caps.quality.map((q) => (
                    <option key={q} value={q}>
                      {QUALITY_LABELS[q] || q}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="数量" hint={oneShotFormat ? "该格式只能 1 张" : "最多 " + caps.maxN}>
                <Select value={String(n)} onChange={(e) => setN(Number(e.target.value))}>
                  {Array.from({ length: effectiveMaxN }, (_, i) => i + 1).map((v) => (
                    <option key={v} value={v}>
                      {v} 张
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="格式" hint={format === "gif" ? "动图，仅 1 张" : format === "svg" ? "矢量，仅 1 张" : undefined}>
                <Select value={format} onChange={(e) => setFormat(e.target.value)}>
                  {caps.formats.map((f) => (
                    <option key={f} value={f}>
                      {FORMAT_LABELS[f] || f.toUpperCase()}
                    </option>
                  ))}
                </Select>
              </Field>
              {caps.complexity ? (
                <Field label="复杂度" hint="规划算力，更慢更准">
                  <Select value={complexity} onChange={(e) => setComplexity(e.target.value)}>
                    {Object.keys(COMPLEXITY_LABELS).map((key) => (
                      <option key={key} value={key}>
                        {COMPLEXITY_LABELS[key]}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              <Field label="背景">
                <Select
                  value={background}
                  onChange={(e) => setBackground(e.target.value)}
                  disabled={!caps.background || format === "jpeg" || oneShotFormat}
                >
                  <option value="auto">自动</option>
                  <option value="opaque">不透明</option>
                  <option value="transparent">透明（PNG/WebP）</option>
                </Select>
              </Field>
              {format === "jpeg" || format === "webp" ? (
                <Field label="压缩质量" hint="0-100">
                  <TextInput
                    type="number"
                    min={0}
                    max={100}
                    value={compression}
                    onChange={(e) => setCompression(Math.max(0, Math.min(100, Number(e.target.value) || 90)))}
                    className="h-9"
                  />
                </Field>
              ) : null}
              <Field label="内容审核" hint="大多留 auto">
                <Select value={moderation} onChange={(e) => setModeration(e.target.value)}>
                  <option value="auto">auto</option>
                  <option value="low">low</option>
                </Select>
              </Field>
            </div>

            {format === "gif" ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2.5">
                  <Field label="GIF 帧数" hint="2–16">
                    <TextInput
                      type="number"
                      min={2}
                      max={16}
                      value={frameCount}
                      onChange={(e) => setFrameCount(Math.max(2, Math.min(16, Number(e.target.value) || 9)))}
                      className="h-9"
                    />
                  </Field>
                  <Field label="帧间隔" hint="毫秒，10 的倍数">
                    <TextInput
                      type="number"
                      min={10}
                      step={10}
                      value={frameDuration}
                      onChange={(e) => setFrameDuration(Math.max(10, Math.min(655350, Number(e.target.value) || 200)))}
                      className="h-9"
                    />
                  </Field>
                </div>
                <p className="rounded-lg border border-line bg-app px-2.5 py-2 text-[10.5px] leading-relaxed text-faint">
                  动图不支持遮罩与压缩质量；部分中转会忽略帧数与帧间隔，按默认 9 帧 / 200ms 输出。
                </p>
              </div>
            ) : null}

            {format === "svg" ? (
              <p className="rounded-lg border border-line bg-app px-2.5 py-2 text-[10.5px] leading-relaxed text-faint">
                SVG 只输出 1 张，不支持压缩与遮罩。部分中转尚未支持 SVG 时可能回退成 PNG，结果卡片会标注实际格式。
              </p>
            ) : null}

            <div className="rounded-xl border border-line bg-app">
              <button
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full items-center justify-between px-3 py-2 text-[11.5px] text-dim hover:text-soft"
              >
                <span>高级参数（合并进请求体，JSON）</span>
                {showAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              {showAdvanced ? (
                <div className="border-t border-line p-2">
                  <textarea
                    value={advanced}
                    onChange={(e) => setAdvanced(e.target.value)}
                    rows={4}
                    spellCheck={false}
                    placeholder='例如 {"input_fidelity":"high"}'
                    className="w-full resize-none rounded-lg border border-line2 bg-surface p-2 font-mono text-[11.5px] text-soft outline-none focus:border-violet-500/60"
                  />
                  <p className="mt-1 text-[10.5px] leading-relaxed text-faint">
                    中转的私有参数、input_fidelity、seed 之类都从这里透传，会覆盖同名参数。
                  </p>
                </div>
              ) : null}
            </div>

            </div>
            {advancedError ? (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-danger">{advancedError}</div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="shrink-0 px-2 py-2 sm:px-3">
        <div className="mx-auto flex w-full max-w-[768px] items-center gap-1.5">
          <div className="flex shrink-0 rounded-lg border border-line2 bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setMode("generate")}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11.5px] transition",
                mode === "generate" ? "bg-violet-500/20 text-accent" : "text-dim hover:text-soft"
              )}
            >
              文生图
            </button>
            <button
              type="button"
              onClick={() => setMode("edit")}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11.5px] transition",
                mode === "edit" ? "bg-violet-500/20 text-accent" : "text-dim hover:text-soft"
              )}
            >
              编辑 / 参考图
            </button>
          </div>
          <button
            type="button"
            title="生成参数" onClick={() => setShowSettings((v) => !v)}
            className={cn(
              "flex min-w-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition",
              showSettings ? "border-violet-500/50 bg-violet-500/10 text-accent" : "border-line2 text-dim hover:border-line-strong hover:text-soft"
            )}
          >
            <SlidersHorizontal className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {model || "未设模型"} · {size} · {(FORMAT_LABELS[format] || format).toUpperCase()} · {effectiveN} 张
            </span>
          </button>
          {props.testInfo && !props.testInfo.busy && props.testInfo.ok === false ? (
            <span className="hidden shrink-0 text-[10.5px] text-danger/80 sm:block">连接异常</span>
          ) : null}
          <button
            type="button"
            aria-label="发送" onClick={submit}
            disabled={!canGenerate}
            className="ml-auto flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-violet-500 px-3.5 text-[12.5px] font-medium text-white shadow-[0_8px_20px_-10px_rgba(139,92,246,0.95)] transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
          {props.busy ? (
            <>
              <Zap className="h-4 w-4 animate-pulse" />
              <span className="hidden sm:inline">生成中</span>
            </>
          ) : (
            <>
              <Wand2 className="h-4 w-4" />
              <span className="hidden sm:inline">发送</span>
            </>
          )}
          </button>
        </div>
      </div>
    </section>
  );
}
