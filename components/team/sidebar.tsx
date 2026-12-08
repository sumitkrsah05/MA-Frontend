"use client";

/**
 * The conversation list (docs/inte.md §4 "Conversations"): newest first, each
 * with the status of its last run in the shared status vocabulary. Rename and
 * delete sit behind a row menu; deleting asks once more in place.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ChatIcon, FOCUS, IconButton, Input, Menu, MoreHorizontalIcon, PencilIcon, PlusIcon, Skeleton, TrashIcon } from "@/components/ui";
import { useToast } from "@/components/toast";
import { errorText, team, useTeam } from "@/lib/team/store";
import type { ConversationSummary } from "@/lib/team/types";
import { RelTime, StatusMark, statusWord } from "./bits";

function Row({ c, active, status, onOpen }: { c: ConversationSummary; active: boolean; status: string | null; onOpen: () => void }) {
  const toast = useToast();
  const router = useRouter();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<"view" | "rename" | "delete">("view");
  const [title, setTitle] = useState(c.title);
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode === "rename") input.current?.select();
  }, [mode]);

  const rename = async () => {
    const next = title.trim();
    setMode("view");
    if (!next || next === c.title) return setTitle(c.title);
    try {
      await team.rename(c.id, next);
    } catch (e) {
      setTitle(c.title);
      toast("error", errorText(e));
    }
  };
  const remove = async () => {
    try {
      await team.remove(c.id);
      if (active) router.push("/");
    } catch (e) {
      toast("error", errorText(e)); // 409 while its run is working
      setMode("view");
    }
  };

  if (mode === "rename") {
    return (
      <li className="px-2 py-1">
        <Input
          ref={input}
          value={title}
          aria-label="Conversation title"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(e) => {
            if (e.key === "Enter") void rename();
            if (e.key === "Escape") {
              setTitle(c.title);
              setMode("view");
            }
          }}
        />
      </li>
    );
  }
  if (mode === "delete") {
    return (
      <li className="mx-2 my-1 rounded-panel border border-err/40 bg-err-tint p-2.5 animate-fade-in-fast motion-reduce:animate-none">
        <p className="text-12 text-fg">
          Delete <strong className="font-semibold">{c.title}</strong>? Its messages and plans are removed.
        </p>
        <div className="mt-2 flex gap-1.5">
          <Button size="sm" variant="danger" autoFocus onClick={() => void remove()}>
            Delete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode("view")}>
            Keep
          </Button>
        </div>
      </li>
    );
  }
  return (
    <li className="group/row relative px-2">
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? "page" : undefined}
        className={`flex w-full items-start gap-2 rounded-panel px-2 py-2 text-left transition-colors duration-150 ${active ? "bg-fill" : "hover:bg-hover"} ${FOCUS}`}
      >
        <span className="mt-0.5" title={status ? statusWord(status) : "no runs yet"}>
          <StatusMark status={status ?? "pending"} size={14} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate pr-5 text-13 leading-[18px] ${active ? "font-medium text-fg" : "text-fg"}`}>{c.title || "Untitled"}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-11 text-faint">
            {status && <span>{statusWord(status)}</span>}
            {status && <span aria-hidden>·</span>}
            <RelTime ts={c.updated ?? c.created} />
          </span>
        </span>
      </button>
      <span className={`absolute right-3 top-1.5 transition-opacity duration-150 ${menu ? "opacity-100" : "opacity-0 focus-within:opacity-100 group-hover/row:opacity-100"}`}>
        <IconButton label={`Options for ${c.title}`} size={22} ref={setAnchor} onClick={() => setMenu((o) => !o)} aria-haspopup="menu" aria-expanded={menu}>
          <MoreHorizontalIcon size={14} />
        </IconButton>
      </span>
      <Menu
        anchor={anchor}
        open={menu}
        onClose={() => setMenu(false)}
        label="Conversation"
        width={170}
        items={[
          { label: "Rename", icon: <PencilIcon size={13} />, onSelect: () => setMode("rename") },
          { label: "Delete…", icon: <TrashIcon size={13} />, danger: true, onSelect: () => setMode("delete"), separator: true },
        ]}
      />
    </li>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const router = useRouter();
  const conversations = useTeam((s) => s.conversations);
  const convId = useTeam((s) => s.convId);
  const runs = useTeam((s) => s.runs);

  // the live status of a conversation's run wins over the stored last_status
  const liveStatus = (id: string): string | null => {
    for (const r of Object.values(runs)) if (r.conversation_id === id && (r.is_running || (r.pending ?? []).length)) return (r.pending ?? []).length ? "awaiting" : r.status;
    return null;
  };

  return (
    <nav aria-label="Conversations" className="flex h-full w-full flex-col bg-panel">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <Button
          variant="secondary"
          size="md"
          className="w-full justify-start"
          onClick={() => {
            router.push("/");
            onNavigate?.();
          }}
        >
          <PlusIcon size={14} />
          New conversation
        </Button>
      </div>
      <div className="px-4 pb-1 pt-2 text-10 font-semibold uppercase tracking-wide text-faint">Conversations</div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {conversations === null ? (
          <div className="space-y-2 px-4 pt-1" aria-busy="true" aria-label="Loading conversations">
            {[72, 88, 60, 80, 66].map((w, i) => (
              <div key={i} className="space-y-1.5 py-1">
                <Skeleton className="h-3.5" />
                <div style={{ width: `${w}%` }}>
                  <Skeleton className="h-2.5" />
                </div>
              </div>
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <div className="mx-3 mt-2 rounded-panel border border-dashed border-edge px-3 py-5 text-center">
            <ChatIcon size={18} className="mx-auto text-faint" />
            <p className="mt-2 text-12 font-medium text-fg">No conversations yet</p>
            <p className="mt-0.5 text-11 text-muted">Your first message starts one.</p>
          </div>
        ) : (
          <ul className="space-y-0.5">
            {conversations.map((c) => (
              <Row
                key={c.id}
                c={c}
                active={c.id === convId}
                status={liveStatus(c.id) ?? c.last_status ?? null}
                onOpen={() => {
                  router.push(`/?c=${encodeURIComponent(c.id)}`);
                  onNavigate?.();
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </nav>
  );
}
