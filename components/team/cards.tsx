"use client";

/**
 * Cards (docs/inte.md §7): the requests a run is blocked on. Approvals,
 * escalations, the question form and the stopped-run input each have their own
 * body; all are answered with POST /api/runs/{id}/answer.
 *
 * A card is drawn inline in its turn and announced in a compact strip above the
 * composer. When it appears it scrolls into view and takes keyboard focus: on
 * its primary action, except for a high-risk approval, where Approve is never
 * pre-focused. Once answered it is replaced by a one-line record.
 */

import { useEffect, useId, useRef, useState } from "react";
import { AlertIcon, Badge, Button, CheckIcon, FOCUS, Input, QuestionIcon, TerminalIcon } from "@/components/ui";
import { useToast } from "@/components/toast";
import { errorText, team } from "@/lib/team/store";
import type { AnswerBody, Card, FormQuestion } from "@/lib/team/types";
import { Avatar, Fold, formatClock, titleOf, useSpecialists } from "./bits";

const KIND_TITLE: Record<string, string> = {
  approval: "Approval needed",
  escalation: "A decision is needed",
  questions: "A question for you",
  input: "The run is waiting for your answer",
};

/** What the tab title and the pinned strip say about a card. */
export function cardNeed(card: Card): string {
  return { approval: "needs your approval", escalation: "needs a decision", questions: "has a question for you", input: "is waiting for your answer" }[card.kind] ?? "is waiting for you";
}

export function cardDomId(card: Card): string {
  return `card-${card.id}`;
}

function clock(): string {
  return formatClock(Date.now() / 1000).replace(/:\d\d(?!.*:\d\d)/, "");
}

function RiskBadge({ risk }: { risk: string | null | undefined }) {
  if (!risk) return null;
  const tone = risk === "high" ? "err" : risk === "medium" ? "warn" : "neutral";
  return (
    <Badge tone={tone} className="!py-0 !text-10 uppercase tracking-wide">
      {risk === "high" && <AlertIcon size={10} />}
      {risk} risk
    </Badge>
  );
}

function useAnswer(runId: string) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const send = async (body: AnswerBody, record: string) => {
    setBusy(true);
    try {
      await team.answer(runId, body, record);
    } catch (e) {
      // 409: it timed out or was answered elsewhere; never retried automatically
      toast("error", errorText(e));
      setBusy(false);
    }
  };
  return { busy, send };
}

// ---------------------------------------------------- approval, escalation

function DecisionBody({ runId, card, primaryRef }: { runId: string; card: Card; primaryRef: React.RefObject<HTMLButtonElement | null> }) {
  const { busy, send } = useAnswer(runId);
  const [note, setNote] = useState("");
  const [declining, setDeclining] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const noteRef = useRef<HTMLInputElement | null>(null);
  const approval = card.kind === "approval";
  const what = card.tool ?? "the request";
  const q = String(card.question ?? "");
  const [first, ...rest] = q.split("\n");
  const headline = approval ? first.replace(/^\[[^\]]*\]\s*/, "") : q;
  const operation = approval ? rest.join("\n") || (card.input ? JSON.stringify(card.input, null, 2) : "") : "";

  useEffect(() => {
    if (declining) noteRef.current?.focus();
  }, [declining]);

  const decline = () => send({ request_id: card.id, approved: false, note: note.trim() || undefined }, `You ${approval ? "declined" : "rejected"} ${what}${note.trim() ? `: “${note.trim()}”` : ""} · ${clock()}`);

  return (
    <>
      <p className="whitespace-pre-wrap text-13 leading-[19px] text-fg">{headline}</p>
      {card.reasons && card.reasons.length > 0 && <p className="mt-1 text-12 text-muted">Because: {card.reasons.join("; ")}</p>}
      {operation && (
        <div className="mt-2.5">
          <div className="mb-1 text-10 font-semibold uppercase tracking-wide text-faint">The full operation</div>
          <Fold text={operation} lines={14} />
        </div>
      )}

      {declining ? (
        <div className="mt-3 rounded-panel border border-edge bg-raised/60 p-3 animate-fade-in-fast motion-reduce:animate-none">
          <label htmlFor={`${card.id}-note`} className="text-12 font-medium text-fg">
            Tell the team why
          </label>
          <p className="mb-2 text-11 text-muted">Your note is handed to the specialist as a correction, so it can try another way.</p>
          <Input
            id={`${card.id}-note`}
            ref={noteRef}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="For example: read the file instead of deleting it"
            onKeyDown={(e) => {
              if (e.key === "Enter") void decline();
            }}
          />
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button variant="danger" size="sm" loading={busy} onClick={() => void decline()}>
              {approval ? "Decline" : "Reject"}
              {note.trim() ? " with this note" : " without a note"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDeclining(false)}>
              Back
            </Button>
          </div>
        </div>
      ) : confirmAll ? (
        <div className="mt-3 rounded-panel border border-err/40 bg-err-tint p-3 animate-fade-in-fast motion-reduce:animate-none" role="alert">
          <div className="text-13 font-semibold text-err">Turn on auto-approve?</div>
          <p className="mt-1 text-12 leading-[17px] text-fg">
            Every approval card is skipped from now on, in this run and later ones, <strong>high-risk ones included</strong>. Code runs and files are written without asking. You can turn it off in Settings.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button variant="danger" size="sm" loading={busy} onClick={() => void send({ request_id: card.id, approved: true, approve_all: true }, `You approved ${what} and turned on auto-approve · ${clock()}`)}>
              Approve all from now on
            </Button>
            <Button variant="ghost" size="sm" autoFocus onClick={() => setConfirmAll(false)}>
              Keep asking me
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button ref={primaryRef} variant="primary" size="sm" loading={busy} onClick={() => void send({ request_id: card.id, approved: true }, `You approved ${what} · ${clock()}`)}>
            <CheckIcon size={13} />
            Approve
          </Button>
          <Button variant="danger" size="sm" disabled={busy} onClick={() => setDeclining(true)}>
            {approval ? "Decline…" : "Reject…"}
          </Button>
          {approval && (
            <button type="button" disabled={busy} onClick={() => setConfirmAll(true)} className={`ml-auto rounded px-1 text-11 text-muted underline-offset-2 hover:text-fg hover:underline ${FOCUS}`}>
              Approve all…
            </button>
          )}
        </div>
      )}
    </>
  );
}

// ----------------------------------------------------------- question form

interface Filled {
  selected: string[];
  text: string;
}

function QuestionField({ q, value, onChange, name }: { q: FormQuestion; value: Filled; onChange: (v: Filled) => void; name: string }) {
  const multi = q.type === "multi";
  const toggle = (label: string) => {
    if (multi) onChange({ ...value, selected: value.selected.includes(label) ? value.selected.filter((x) => x !== label) : [...value.selected, label] });
    else onChange({ ...value, selected: [label] });
  };
  return (
    <fieldset className="rounded-panel border border-edge-soft bg-raised/40 p-3">
      <legend className="sr-only">{q.question}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {q.header && (
          <Badge tone="accent" className="!py-0 !text-10">
            {q.header}
          </Badge>
        )}
        {q.risk === "high" && (
          <Badge tone="err" className="!py-0 !text-10" title="A high-risk question always comes to you, even with auto-approve on.">
            high risk
          </Badge>
        )}
        <span className="text-11 text-faint">{multi ? "pick any that apply" : q.type === "text" ? "optional" : "pick one"}</span>
      </div>
      <p className="mt-1.5 text-13 font-medium leading-[19px] text-fg">{q.question}</p>
      {(q.options ?? []).length > 0 && (
        <div className="mt-2 grid gap-1.5">
          {(q.options ?? []).map((o) => {
            const on = value.selected.includes(o.label);
            const dimmed = value.text.trim().length > 0; // a typed answer replaces the selection
            return (
              <label
                key={o.label}
                className={`flex cursor-pointer items-start gap-2.5 rounded-card border px-2.5 py-2 transition-[border-color,background-color,opacity] duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/70 ${on ? "border-accent/60 bg-accent-tint" : "border-edge bg-panel hover:border-faint/60"} ${dimmed ? "opacity-55" : ""}`}
              >
                <input type={multi ? "checkbox" : "radio"} name={name} value={o.label} checked={on} onChange={() => toggle(o.label)} className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent outline-none" />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5 text-13 text-fg">
                    {o.label}
                    {(o.recommended || q.recommended === o.label) && (
                      <Badge tone="ok" className="!py-0 !text-10">
                        suggested
                      </Badge>
                    )}
                  </span>
                  {o.description && <span className="block text-12 leading-[17px] text-muted">{o.description}</span>}
                </span>
              </label>
            );
          })}
        </div>
      )}
      {(q.type === "text" || q.allow_text !== false) && (
        <Input
          className="mt-2"
          value={value.text}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          aria-label={q.type === "text" ? q.question : `${q.question}: your own answer`}
          placeholder={q.type === "text" ? "Type your answer (optional)" : "…or type your own answer (it replaces the choice above)"}
        />
      )}
    </fieldset>
  );
}

/** Deadlines survive a re-render or a remount of the card: one per request id. */
const DEADLINES = new Map<string, number>();

function QuestionsBody({ runId, card, primaryRef }: { runId: string; card: Card; primaryRef: React.RefObject<HTMLButtonElement | null> }) {
  const { busy, send } = useAnswer(runId);
  const form = card.form!;
  const questions = form.questions ?? [];
  const [filled, setFilled] = useState<Record<string, Filled>>(() => Object.fromEntries(questions.map((q) => [q.id, { selected: [], text: "" }])));
  const filledRef = useRef(filled);
  useEffect(() => {
    filledRef.current = filled;
  }, [filled]);

  const answers = (f: Record<string, Filled>) => Object.fromEntries(questions.map((q) => [q.id, { selected: f[q.id]?.selected ?? [], text: (f[q.id]?.text ?? "").trim() }]));
  const n = questions.length;

  // the idle clock: starts at timeout_s, restarts on any input in the card, and sends the timeout reply at zero
  const idleMs = Math.max(0, Number(form.timeout_s ?? 0)) * 1000;
  const [left, setLeft] = useState<number | null>(null);
  const sentRef = useRef(false);
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });
  useEffect(() => {
    if (!idleMs) return;
    if (!DEADLINES.has(card.id)) DEADLINES.set(card.id, Date.now() + idleMs);
    const tick = () => {
      const ms = (DEADLINES.get(card.id) ?? Date.now()) - Date.now();
      setLeft(Math.max(0, Math.ceil(ms / 1000)));
      if (ms <= 0 && !sentRef.current) {
        sentRef.current = true;
        DEADLINES.delete(card.id);
        void sendRef.current({ request_id: card.id, answer: JSON.stringify({ answers: answers(filledRef.current), timeout: true }) }, `The question form ran out of time; the run stopped to wait for you · ${clock()}`);
      }
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
    // `answers` reads the latest values through a ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, idleMs]);
  const touch = () => {
    if (idleMs && !sentRef.current) DEADLINES.set(card.id, Date.now() + idleMs);
  };

  const urgent = left !== null && left <= 30;
  return (
    <div onInput={touch} onChange={touch} onKeyDown={touch} onPointerDown={touch}>
      {form.note && <p className="text-12 leading-[17px] text-muted">{form.note}</p>}
      <div className="mt-2.5 space-y-2.5">
        {questions.map((q) => (
          <QuestionField key={q.id} q={q} name={`${card.id}-${q.id}`} value={filled[q.id] ?? { selected: [], text: "" }} onChange={(v) => setFilled((f) => ({ ...f, [q.id]: v }))} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          ref={primaryRef}
          variant="primary"
          size="sm"
          loading={busy}
          onClick={() => {
            sentRef.current = true;
            DEADLINES.delete(card.id);
            void send({ request_id: card.id, answer: JSON.stringify({ answers: answers(filled) }) }, `You answered ${n} question${n === 1 ? "" : "s"} · ${clock()}`);
          }}
        >
          Send answers
        </Button>
        <Button
          size="sm"
          disabled={busy}
          title="Skip the form: every question takes its suggested option"
          onClick={() => {
            sentRef.current = true;
            DEADLINES.delete(card.id);
            void send({ request_id: card.id, answer: JSON.stringify({ dismissed: true }) }, `You used the suggested answers · ${clock()}`);
          }}
        >
          Use the suggested answers
        </Button>
        {left !== null && (
          <span className={`ml-auto inline-flex items-center gap-1.5 text-11 ${urgent ? "font-medium text-warn" : "text-muted"}`} role="timer" aria-label="Time left to answer" title="With no answer by then, the run stops and waits for you. Anything you do in this card restarts the clock.">
            <span className="font-mono tabular-nums">
              {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
            </span>
            until the run stops to wait
          </span>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------- stopped-run input

function InputBody({ runId, card, primaryRef }: { runId: string; card: Card; primaryRef: React.RefObject<HTMLButtonElement | null> }) {
  const { busy, send } = useAnswer(runId);
  const [text, setText] = useState("");
  const go = (answer: string) => {
    const a = answer.trim();
    if (a) void send({ request_id: card.id, answer: a }, `You answered: “${a.length > 80 ? a.slice(0, 77) + "…" : a}” · ${clock()}`);
  };
  return (
    <>
      <p className="whitespace-pre-wrap text-13 leading-[19px] text-fg">{card.question}</p>
      {card.options && card.options.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {card.options.map((o) => (
            <Button key={String(o)} size="sm" disabled={busy} onClick={() => go(String(o))}>
              {String(o)}
            </Button>
          ))}
        </div>
      )}
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          go(text);
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} aria-label="Your answer" placeholder={card.options?.length ? "…or type an answer" : "Type your answer"} className="flex-1" autoFocus />
        <Button ref={primaryRef} type="submit" variant="primary" size="sm" loading={busy} disabled={!text.trim()}>
          Send
        </Button>
      </form>
    </>
  );
}

// -------------------------------------------------------------------- card

export function RequestCard({ runId, card }: { runId: string; card: Card }) {
  const specialists = useSpecialists();
  const titleId = useId();
  const box = useRef<HTMLDivElement | null>(null);
  const primary = useRef<HTMLButtonElement | null>(null);
  const high = card.risk === "high";
  const title = card.kind === "questions" ? (card.form?.title ?? KIND_TITLE.questions) : (KIND_TITLE[card.kind] ?? "Waiting for you");

  // impossible to miss: into view, and focus on the primary action (never Approve when the risk is high)
  useEffect(() => {
    box.current?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    if (high && card.kind === "approval") box.current?.focus({ preventScroll: true });
    else if (card.kind !== "input") primary.current?.focus({ preventScroll: true });
  }, [card.id, card.kind, high]);

  const edge = high ? "border-err/60 shadow-[0_0_0_3px_var(--c-err-tint)]" : card.kind === "approval" || card.kind === "escalation" ? "border-warn/55 shadow-[0_0_0_3px_var(--c-warn-tint)]" : "border-accent/50 shadow-[0_0_0_3px_var(--c-accent-tint)]";
  const iconTone = high ? "bg-err-tint text-err" : card.kind === "questions" || card.kind === "input" ? "bg-accent-tint text-accent" : "bg-warn-tint text-warn";

  return (
    <div
      id={cardDomId(card)}
      ref={box}
      tabIndex={-1}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-modal="false"
      style={{ outlineColor: high ? "var(--c-err)" : undefined, borderRadius: 12 }}
      className={`rounded-composer border bg-panel p-3.5 outline-none animate-card-in motion-reduce:animate-none ${edge}`}
    >
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${iconTone}`}>{card.kind === "approval" ? <TerminalIcon size={13} /> : card.kind === "escalation" ? <AlertIcon size={13} /> : <QuestionIcon size={13} />}</span>
        <h3 id={titleId} className="text-13 font-semibold text-fg">
          {title}
        </h3>
        {card.agent && (
          <span className="inline-flex items-center gap-1.5 text-12 text-muted">
            <Avatar name={card.agent} title={titleOf(specialists, card.agent)} size={18} />
            {titleOf(specialists, card.agent)}
          </span>
        )}
        {card.tool && <code className="rounded-chip bg-raised px-1.5 py-0.5 font-mono text-11 text-fg">{card.tool}</code>}
        <RiskBadge risk={card.risk} />
        {card.stateless && (
          <Badge tone="warn" className="!py-0 !text-10" title="The run stopped for this; answering restarts it from that point.">
            run stopped
          </Badge>
        )}
      </div>
      {card.kind === "questions" && card.form ? (
        <QuestionsBody runId={runId} card={card} primaryRef={primary} />
      ) : card.kind === "approval" || card.kind === "escalation" ? (
        <DecisionBody runId={runId} card={card} primaryRef={primary} />
      ) : (
        <InputBody runId={runId} card={card} primaryRef={primary} />
      )}
    </div>
  );
}

/** The one-line record that replaces an answered card. */
export function AnswerRecord({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 rounded-card border border-edge-soft bg-raised/50 px-2.5 py-1.5 text-12 text-muted animate-fade-in-fast motion-reduce:animate-none">
      <CheckIcon size={13} className="mt-0.5 shrink-0 text-ok" />
      <span>{text}</span>
    </div>
  );
}

/** The compact copy pinned above the composer: it names the card and takes the person to it. */
export function PinnedCards({ items }: { items: { runId: string; card: Card }[] }) {
  const specialists = useSpecialists();
  if (!items.length) return null;
  return (
    <div className="space-y-1.5" role="region" aria-label="Waiting for you">
      {items.map(({ card }) => {
        const high = card.risk === "high";
        return (
          <div key={card.id} className={`flex items-center gap-2.5 rounded-panel border px-3 py-2 animate-step-in motion-reduce:animate-none ${high ? "border-err/50 bg-err-tint" : "border-warn/50 bg-warn-tint"}`}>
            <span className="relative flex h-2 w-2 shrink-0" aria-hidden>
              <span className={`absolute inset-0 rounded-full ${high ? "bg-err" : "bg-warn"}`} />
            </span>
            <span className="min-w-0 flex-1 truncate text-12 text-fg">
              <strong className="font-semibold">{card.agent ? titleOf(specialists, card.agent) : "The team"}</strong> {cardNeed(card)}
              {card.tool && (
                <>
                  {" "}
                  to run <code className="font-mono text-11">{card.tool}</code>
                </>
              )}
              {card.risk && <span className={high ? "font-semibold text-err" : "text-muted"}> · {card.risk} risk</span>}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const el = document.getElementById(cardDomId(card));
                el?.scrollIntoView({ block: "center", behavior: "smooth" });
                (el?.querySelector("button, input") as HTMLElement | null)?.focus({ preventScroll: true });
                if (high) el?.focus({ preventScroll: true });
              }}
            >
              Review
            </Button>
          </div>
        );
      })}
    </div>
  );
}
