"use client";

/**
 * The composer and the steering bar (docs/inte.md §3, §8). Enter sends,
 * Shift+Enter is a new line. Send is disabled while a run works anywhere (the
 * backend runs one at a time) and until the server has answered the last send.
 * While the open conversation's run works, the steering bar sits above the
 * box: pause/resume, add a note, switch shape, cancel, stop one specialist.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpIcon, Button, CloseIcon, ConfirmButton, FOCUS, FileIcon, Input, Menu, PaperclipIcon, PlayIcon, type MenuItem } from "@/components/ui";
import { useToast } from "@/components/toast";
import { formatBytes } from "@/lib/format";
import { errorText, team, useTeam, workingRunOf } from "@/lib/team/store";
import type { Attachment, Card, RunSummary } from "@/lib/team/types";
import { Avatar, LiveTimer, StatusMark, dur, titleOf, useSpecialists } from "./bits";

// ------------------------------------------------------------- steering

function AgentChip({ runId, name }: { runId: string; name: string }) {
  const specialists = useSpecialists();
  const toast = useToast();
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  const title = titleOf(specialists, name);
  return (
    <button
      type="button"
      title={armed ? `Click again to stop ${title}; the rest of the team carries on` : `Stop ${title} alone`}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        team.cancelAgent(runId, name).catch((e) => toast("error", errorText(e)));
      }}
      className={`inline-flex h-6 items-center gap-1.5 rounded-full border pl-0.5 pr-2 text-11 transition-colors duration-150 ${armed ? "border-err/50 bg-err-tint text-err" : "border-edge bg-panel text-muted hover:border-faint/60 hover:text-fg"} ${FOCUS}`}
    >
      <Avatar name={name} title={title} size={18} />
      {armed ? `Stop ${title}?` : title}
    </button>
  );
}

export function SteerBar({ run, pending }: { run: RunSummary; pending: Card[] }) {
  const toast = useToast();
  const patterns = useTeam((s) => s.settings?.patterns);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [pausing, setPausing] = useState(false);
  const [shapeAnchor, setShapeAnchor] = useState<HTMLElement | null>(null);
  const [shapeOpen, setShapeOpen] = useState(false);
  const paused = run.status === "paused" || !!run.paused_at;
  const waiting = pending.length > 0;
  const est = run.estimate ?? {};

  // "pausing…" holds until the server reports paused_at (a pause lands at the agent's next checkpoint)
  const pauseShown = pausing && !paused;

  const act = async (action: "pause" | "resume" | "inject" | "switch" | "cancel", body: Record<string, unknown> = {}, done?: string) => {
    try {
      await team.steer(run.id, action, body);
      if (done) toast("info", done);
    } catch (e) {
      toast("error", errorText(e)); // 409: the run is no longer running
    } finally {
      if (action === "pause" || action === "resume") setPausing(false);
    }
  };

  const shapes: MenuItem[] = (patterns ?? ["sequential", "parallel", "conversation"])
    .filter((p) => !["auto", "direct", "conditional"].includes(p))
    .map((p) => ({ label: p, onSelect: () => void act("switch", { pattern: p }, `Switching to ${p} at the next step boundary. Finished steps are kept.`) }));

  const word = paused ? "paused" : pauseShown ? "pausing…" : waiting ? "waiting for you" : "working";
  return (
    <div className="rounded-panel border border-edge bg-panel shadow-hair animate-step-in motion-reduce:animate-none" role="toolbar" aria-label="Steer the run">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-3 py-2">
        <span className="inline-flex items-center gap-1.5 text-12 font-medium text-fg" role="status" aria-live="polite">
          <StatusMark status={paused || pauseShown ? "paused" : waiting ? "awaiting" : "running"} size={14} />
          {word}
        </span>
        <span className="text-11 tabular-nums text-muted">
          {est.steps_total ? `${est.steps_done ?? 0}/${est.steps_total} steps · ` : ""}
          {est.estimated_remaining_s != null && !paused ? `about ${dur(est.estimated_remaining_s)} left · ` : ""}
          <LiveTimer from={run.started} />
        </span>
        <span className="flex flex-wrap items-center gap-1">
          {(run.running_agents ?? []).map((a) => (
            <AgentChip key={a} runId={run.id} name={a} />
          ))}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-1">
          {paused ? (
            <Button size="sm" variant="primary" onClick={() => void act("resume")}>
              <PlayIcon size={12} />
              Resume
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              loading={pauseShown}
              onClick={() => {
                setPausing(true);
                void act("pause");
              }}
            >
              Pause
            </Button>
          )}
          <Button size="sm" variant="ghost" aria-expanded={noteOpen} onClick={() => setNoteOpen((o) => !o)}>
            Add a note
          </Button>
          <Button size="sm" variant="ghost" ref={setShapeAnchor} aria-haspopup="menu" aria-expanded={shapeOpen} onClick={() => setShapeOpen((o) => !o)}>
            Switch shape
          </Button>
          <Menu anchor={shapeAnchor} open={shapeOpen} onClose={() => setShapeOpen(false)} items={shapes} label="Switch the plan's shape" placement="top-end" width={180} />
          <ConfirmButton label="Cancel" confirmLabel="Cancel the run" onConfirm={() => void act("cancel", { reason: "cancelled from the web interface" })} title="Every specialist stops at its next checkpoint; finished work is kept" />
        </span>
      </div>
      {noteOpen && (
        <form
          className="flex gap-2 border-t border-edge-soft px-3 py-2 animate-fade-in-fast motion-reduce:animate-none"
          onSubmit={(e) => {
            e.preventDefault();
            const text = note.trim();
            if (!text) return;
            setNote("");
            setNoteOpen(false);
            void act("inject", { note: text, kind: "requirement" }, "Note queued. The working specialist sees it at its next step.");
          }}
        >
          <Input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setNoteOpen(false);
            }}
            aria-label="A note for the team"
            placeholder="A requirement to add, delivered without stopping the run"
            className="flex-1"
          />
          <Button type="submit" size="sm" variant="primary" disabled={!note.trim()}>
            Send note
          </Button>
        </form>
      )}
    </div>
  );
}

// ------------------------------------------------------------- composer

export interface Draft {
  text: string;
  /** bumped to ask the composer to take focus */
  focus: number;
}

export function Composer({ draft, onDraft, onSent, autoFocus, large }: { draft: Draft; onDraft: (text: string) => void; onSent: (conversationId: string) => void; autoFocus?: boolean; large?: boolean }) {
  const toast = useToast();
  const runs = useTeam((s) => s.runs);
  const convId = useTeam((s) => s.convId);
  const settings = useTeam((s) => s.settings);
  const conversations = useTeam((s) => s.conversations);
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [dataDir, setDataDir] = useState<string | null>(null);
  const [batch, setBatch] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const [pattern, setPattern] = useState<string | null>(null);
  const [shapeAnchor, setShapeAnchor] = useState<HTMLElement | null>(null);
  const [shapeOpen, setShapeOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement | null>(null);
  const picker = useRef<HTMLInputElement | null>(null);

  const working = workingRunOf(runs);
  const elsewhere = working && working.conversation_id !== convId ? (conversations?.find((c) => c.id === working.conversation_id)?.title ?? "another conversation") : null;
  const text = draft.text;
  const canSend = !!text.trim() && !sending && !working && !uploading;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  useEffect(() => {
    if (draft.focus || autoFocus) box.current?.focus();
  }, [draft.focus, autoFocus]);

  const attach = async (list: File[]) => {
    if (!list.length) return;
    setUploading(true);
    try {
      const d = await team.upload(list, batch);
      setDataDir(d.data_dir);
      setBatch(d.relative_dir.split("/").pop() ?? null);
      setFiles((f) => [...f, ...d.files]);
    } catch (e) {
      toast("error", `Upload failed: ${errorText(e)}`);
    } finally {
      setUploading(false);
    }
  };

  const send = async () => {
    if (!canSend) return;
    const body = { text: text.trim(), data_dir: dataDir, attachments: files, pattern: pattern ?? undefined };
    setSending(true);
    setProblem(null);
    onDraft("");
    try {
      const id = await team.send(body);
      setFiles([]);
      setDataDir(null);
      setBatch(null);
      onSent(id);
    } catch (e) {
      onDraft(body.text); // nothing is lost on a refused send
      const status = (e as { status?: number }).status;
      if (status === 422) setProblem(errorText(e)); // bad input: beside the control that caused it
      else toast("error", errorText(e)); // 409 and the rest: a toast, never retried automatically
    } finally {
      setSending(false);
    }
  };

  const shapes: MenuItem[] = [
    { label: "Let the lead decide", onSelect: () => setPattern(null) },
    ...(settings?.patterns ?? []).filter((p) => p !== "auto").map((p, i) => ({ label: p, onSelect: () => setPattern(p), separator: i === 0 })),
  ];

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void attach(Array.from(e.dataTransfer.files ?? []));
        }}
        className={`focus-glow rounded-composer border bg-panel shadow-composer transition-[border-color,box-shadow] duration-200 ${over ? "border-accent" : problem ? "border-err/60" : "border-edge focus-within:border-accent/60"}`}
      >
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-3 pt-3">
            {files.map((a) => (
              <span key={a.path ?? a.name} className="inline-flex items-center gap-1.5 rounded-chip border border-edge bg-raised py-0.5 pl-1.5 pr-0.5 text-12 text-fg">
                <FileIcon size={12} className="text-muted" />
                {a.name}
                {a.size != null && <span className="text-11 text-faint">{formatBytes(a.size)}</span>}
                <button
                  type="button"
                  aria-label={`Remove ${a.name}`}
                  onClick={() => {
                    const next = files.filter((x) => x !== a);
                    setFiles(next);
                    if (!next.length) {
                      setDataDir(null);
                      setBatch(null);
                    }
                  }}
                  className={`flex h-4 w-4 items-center justify-center rounded text-faint hover:bg-hover hover:text-fg ${FOCUS}`}
                >
                  <CloseIcon size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={box}
          rows={large ? 3 : 1}
          value={text}
          onChange={(e) => {
            onDraft(e.target.value);
            if (problem) setProblem(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          aria-label="Message the team"
          aria-invalid={!!problem}
          aria-describedby={problem ? "composer-problem" : "composer-hint"}
          placeholder={working ? "The team is working. You can type your next message meanwhile." : "Describe what you want done"}
          className={`block w-full resize-none bg-transparent px-3.5 pt-3 text-14 leading-[21px] text-fg outline-none placeholder:text-faint ${large ? "min-h-[84px]" : "min-h-[44px]"}`}
        />
        <div className="flex items-center gap-1 px-2 pb-2 pt-1">
          <input ref={picker} type="file" multiple hidden onChange={(e) => { void attach(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <Button size="sm" variant="ghost" loading={uploading} onClick={() => picker.current?.click()} title="Attach files (or drop them here)">
            {!uploading && <PaperclipIcon size={13} />}
            Attach
          </Button>
          <Button size="sm" variant="ghost" ref={setShapeAnchor} aria-haspopup="menu" aria-expanded={shapeOpen} onClick={() => setShapeOpen((o) => !o)} title="Force a team shape for this message. Leave it to the lead for normal use.">
            {pattern ? `Shape: ${pattern}` : "Shape: lead decides"}
          </Button>
          <Menu anchor={shapeAnchor} open={shapeOpen} onClose={() => setShapeOpen(false)} items={shapes} label="Team shape" placement="top-start" width={200} />
          <span id="composer-hint" className="ml-auto hidden text-11 text-faint sm:inline">
            {working ? (elsewhere ? `Working in “${elsewhere}”` : "One run at a time") : "Enter to send · Shift+Enter for a new line"}
          </span>
          <button
            type="button"
            onClick={() => void send()}
            disabled={!canSend}
            aria-label="Send"
            title={working ? "One run at a time: wait for the team, or cancel the run" : "Send (Enter)"}
            className={`press ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-[background-color,opacity,transform] duration-150 ${canSend ? "bg-accent text-on-accent hover:bg-accent/90" : "bg-fill text-faint"} ${FOCUS}`}
          >
            {sending ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" /> : <ArrowUpIcon size={15} />}
          </button>
        </div>
      </div>
      {problem && (
        <p id="composer-problem" role="alert" className="mt-1.5 px-1 text-12 text-err">
          {problem}
        </p>
      )}
    </div>
  );
}
