import { SquarePen } from "lucide-react";
import type { Generation } from "../types";

export default function HistoryRail(props: {
  generations: Generation[]; active: string; onOpen: (id: string) => void;
}) {
  const chats = new Map<string, string>();
  for (const gen of props.generations) chats.set(gen.chatId, gen.prompt);
  return (
    <aside className="flex h-full w-60 flex-col border-r border-line bg-panel p-3">
      <button className="flex items-center gap-2 rounded-xl border border-line2 bg-surface px-3 py-2.5 text-sm text-ink hover:bg-elevated" onClick={() => props.onOpen(crypto.randomUUID())}>
        <SquarePen size={16} />新对话
      </button>
      <h2 className="mb-2 mt-6 px-3 text-xs text-faint">最近对话</h2>
      <nav className="min-h-0 flex-1 overflow-y-auto">
        {[...chats].map(([id, title]) => (
          <button key={id} title={title} aria-current={props.active === id} onClick={() => props.onOpen(id)}
            className="block w-full truncate rounded-lg px-3 py-2.5 text-left text-[13px] text-soft hover:bg-surface aria-current:bg-elevated aria-current:text-ink">{title}</button>
        ))}
        {!chats.size && <p className="px-3 text-xs text-dim">发送后自动保存在本机</p>}
      </nav>
    </aside>
  );
}
