import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Clock, Copy, Cpu, Download, Image as ImageIcon, Quote, Sparkles, X } from "lucide-react";
import type { Generation, GenerationProgress } from "../types";
import { formatMs, formatTime, formatTokens, formatUsd } from "../types";
import { cn } from "../ui";

type ActiveProgress = { stage: Extract<GenerationProgress, { type: "stage" }> | null; preview: string; elapsed: number };

function Avatar() {
  return (
    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-600">
      <Sparkles className="h-3 w-3 text-white" />
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 200;
  return (
    <div className="flex justify-end">
      <div className="max-w-[78%] rounded-2xl rounded-br-md border border-line2 bg-elevated px-3.5 py-2 text-[13px] leading-relaxed text-ink">
        <p className={cn("whitespace-pre-wrap break-words", long && !expanded && "line-clamp-4")}>{text}</p>
        {long ? (
          <button onClick={() => setExpanded((v) => !v)} className="mt-1 text-[10.5px] text-dim hover:text-soft">
            {expanded ? "收起" : "展开全部"}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <span className="flex items-center gap-1">
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="h-1.5 w-1.5 rounded-full bg-faint motion-safe:animate-bounce"
          style={{ animationDelay: delay + "ms" }}
        />
      ))}
    </span>
  );
}

function CopyPrompt(props: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      onClick={() => navigator.clipboard?.writeText(props.text).then(() => setCopied(true))}
      className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-dim transition hover:bg-elevated hover:text-soft"
    >
      {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
      {copied ? "已复制" : "复制提示词"}
    </button>
  );
}

function ImageTile(props: { url: string; open: () => void; onReference: (url: string) => void }) {
  const path = props.url.startsWith("/files/") ? props.url : "/files/" + props.url.replace(/^\\+/, "");
  return (
    <div className="w-fit max-w-[320px] shrink-0">
      <button
        type="button"
        onClick={props.open}
        className="block w-fit max-w-full overflow-hidden rounded-xl border border-line bg-surface transition hover:border-line-strong"
      >
        <img
          src={props.url}
          alt="生成结果"
          loading="lazy"
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData("application/x-studio-image", path);
            event.dataTransfer.effectAllowed = "copy";
          }}
          className="block max-h-[320px] max-w-[min(320px,100%)] cursor-zoom-in object-contain"
        />
      </button>
      <div className="mt-1 flex items-center gap-1">
        <button
          type="button"
          onClick={() => props.onReference(props.url)}
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-dim transition hover:bg-elevated hover:text-soft"
        >
          <Quote className="h-3 w-3" />引用
        </button>
        <a
          href={props.url}
          download
          className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-dim transition hover:bg-elevated hover:text-soft"
        >
          <Download className="h-3 w-3" />下载
        </a>
      </div>
    </div>
  );
}

function Meta({ gen }: { gen: Generation }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] leading-none text-faint">
      <span className="flex items-center gap-1"><Cpu className="h-3 w-3" />{gen.providerName}</span>
      <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{formatMs(gen.latencyMs)}</span>
      <span>{gen.params.n} 张 · {gen.params.output_format.toUpperCase()}</span>
      {gen.outputFormatActual && gen.outputFormatActual !== gen.params.output_format ? <span>实际 {gen.outputFormatActual.toUpperCase()}</span> : null}
      {gen.params.quality ? <span>画质 {gen.params.quality}</span> : null}
      {gen.tokens && gen.tokens.totalTokens > 0 ? (
        <span>{formatTokens(gen.tokens.totalTokens)} tokens{gen.costUsd ? " · 约 " + formatUsd(gen.costUsd) : ""}</span>
      ) : null}
      <CopyPrompt text={gen.prompt} />
    </div>
  );
}

function ProgressCard({ stage, preview, elapsed }: ActiveProgress) {
  const waiting = stage?.stage === "upstream";
  const saving = stage?.stage === "saving";
  const estimated = Math.min(92, Math.floor(5 + 88 * (1 - Math.exp(-elapsed / 100000))));
  const percent = saving ? 98 : waiting ? Math.max(preview ? 65 : 0, estimated) : null;
  const label = saving ? "正在保存图片"
    : waiting ? (stage.attempt > 1 ? "正在重试上游" : preview ? "已收到上游预览" : "等待上游生成")
    : stage?.stage === "queued" ? "等待可用生成名额" : "正在提交请求";
  return (
    <div className="shrink-0 border-b border-line px-4 py-3" aria-label="生成进度">
      <div className="mx-auto flex w-full max-w-[768px] gap-2.5">
        <Avatar />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <div role="status" className="flex items-center gap-2 text-[12.5px] font-medium text-soft">{label}</div>
            <span className="text-[11px] tabular-nums text-dim">
              {formatMs(elapsed)}{percent !== null ? " · 约 " + percent + "%" : ""}
            </span>
          </div>
          <div role="progressbar" aria-label="估算生成进度" aria-valuenow={percent ?? undefined} className="mt-2 h-1 overflow-hidden rounded-full bg-elevated">
            <div
              className={cn("h-full rounded-full bg-accent transition-[width] duration-300", percent === null && "w-1/4 animate-pulse")}
              style={percent === null ? undefined : { width: percent + "%" }}
            />
          </div>
          {waiting ? <p className="mt-1.5 text-[10.5px] text-faint">百分比为估算，完成时间取决于上游响应。</p> : null}
          {preview ? (
            <img src={preview} alt="上游返回的生成预览" className="mt-2 max-h-40 rounded-xl border border-line object-contain" />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Turn(props: { gen: Generation; open: (url: string, prompt: string) => void; onReference: (url: string) => void }) {
  const gen = props.gen;
  return (
    <article id={"message-" + gen.id} className="scroll-mt-3 px-4 py-5">
      <div className="mx-auto w-full max-w-[768px]">
        <UserBubble text={gen.prompt} />
        <div className="mt-3 flex gap-2.5">
          <Avatar />
          <div className="min-w-0 flex-1">
            {gen.status === "error" ? (
              <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.07] p-3">
                <div className="flex items-center gap-2 text-[12.5px] font-medium text-danger">
                  <AlertTriangle className="h-3.5 w-3.5" />生成失败
                </div>
                <p className="mt-1.5 whitespace-pre-wrap break-words text-[12px] text-danger">{gen.error}</p>
                {gen.errorHint ? <p className="mt-1.5 text-[11.5px] text-soft">{gen.errorHint}</p> : null}
              </div>
            ) : null}

            {gen.files.length > 0 ? (
              <div className="flex flex-wrap gap-3">
                {gen.files.map((url) => (
                  <ImageTile key={url} url={url} open={() => props.open(url, gen.prompt)} onReference={props.onReference} />
                ))}
              </div>
            ) : null}

            {gen.formatNote ? (
              <div className="mt-2 text-[11.5px] text-soft">
                <AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-amber-400" />{gen.formatNote}
              </div>
            ) : null}

            {gen.status !== "error" || gen.files.length ? <Meta gen={gen} /> : null}
            <div className="mt-1 text-[10px] text-faint">{formatTime(gen.createdAt)} · {gen.params.model}</div>
          </div>
        </div>
      </div>
    </article>
  );
}

export default function Results(props: {
  generations: Generation[];
  focusId: string | null;
  progress: ActiveProgress | null;
  pendingPrompt: string;
  onReference: (url: string) => void;
}) {
  const [lightbox, setLightbox] = useState<{ url: string; prompt: string } | null>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const previousNewest = useRef<string | null>(null);
  const ordered = [...props.generations].reverse();
  const showPending = Boolean(props.pendingPrompt) && !props.generations.some(
    (gen) => gen.status === "ok" && gen.prompt === props.pendingPrompt
  );

  useEffect(() => {
    if (props.focusId) document.getElementById("message-" + props.focusId)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [props.focusId]);

  useEffect(() => {
    const newest = props.generations[0]?.id ?? null;
    if (newest && newest !== previousNewest.current) {
      previousNewest.current = newest;
      requestAnimationFrame(() => {
        if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight;
      });
    }
  }, [props.generations]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLightbox(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightbox]);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-app">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4 text-[12px] text-dim">
        <Sparkles className="h-3.5 w-3.5 text-accent" />
        <span className="text-soft">对话</span>
        {props.generations.length > 0 ? <span className="text-faint">{props.generations.length} 轮</span> : null}
      </div>

      {props.progress ? <ProgressCard {...props.progress} /> : null}

      <div ref={feedRef} className="min-h-0 flex-1 overflow-y-auto">
        {!ordered.length && !props.progress ? (
          <div className="flex min-h-full items-center justify-center p-8">
            <div className="max-w-[340px] text-center">
              <ImageIcon className="mx-auto mb-4 h-9 w-9 text-faint" />
              <h2 className="text-[14px] font-medium text-soft">开始一段新对话</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-faint">在下方描述你想要的画面，调好参数后点「生成图片」。生成结果会以对话形式出现在这里。</p>
            </div>
          </div>
        ) : null}

        {showPending ? (
          <div className="px-4 py-5">
            <div className="mx-auto w-full max-w-[768px]">
              <UserBubble text={props.pendingPrompt} />
              <div className="mt-3 flex gap-2.5">
                <Avatar />
                <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-[12px] text-dim">
                  <TypingDots />正在生成
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {ordered.map((gen) => (
          <Turn key={gen.id} gen={gen} open={(url, prompt) => setLightbox({ url, prompt })} onReference={props.onReference} />
        ))}
      </div>

      {lightbox ? (
        <div className="fixed inset-0 z-[70] flex flex-col bg-black/85 p-6" onClick={() => setLightbox(null)}>
          <div className="mb-3 flex items-center justify-between text-muted">
            <span className="max-w-[70%] truncate text-[12px]">{lightbox.prompt}</span>
            <div className="flex gap-2">
              <a
                href={lightbox.url}
                download
                className="flex h-8 items-center gap-1.5 rounded-lg border border-white/15 px-2.5 text-[12px] text-soft"
                onClick={(event) => event.stopPropagation()}
              >
                <Download className="h-3.5 w-3.5" />下载
              </a>
              <button className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15" onClick={() => setLightbox(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center" onClick={(event) => event.stopPropagation()}>
            <img src={lightbox.url} alt="预览" className="max-h-full max-w-full rounded-lg object-contain" />
          </div>
        </div>
      ) : null}
    </section>
  );
}
