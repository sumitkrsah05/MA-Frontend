"use client";

/**
 * Settings (docs/inte.md §4 "Meta and settings"): each control saves on its
 * own with PUT /api/settings. A refused value (422) is reported beside the
 * control that caused it. Turning auto-approve on asks once more, because it
 * skips every approval card.
 */

import { useEffect, useState, type ReactNode } from "react";
import { Button, Dialog, Input, Select } from "@/components/ui";
import { errorText, team, useTeam } from "@/lib/team/store";
import type { SettingsPatch } from "@/lib/team/types";
import { API_LABEL } from "@/lib/team/transport";

function Row({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-1.5 border-b border-edge-soft py-3.5 last:border-0 sm:grid-cols-[1fr_220px] sm:items-start">
      <div>
        <div className="text-13 font-medium text-fg">{label}</div>
        {hint && <div className="mt-0.5 text-12 leading-[17px] text-muted">{hint}</div>}
        {error && (
          <div role="alert" className="mt-1 text-12 text-err">
            {error}
          </div>
        )}
      </div>
      <div className="sm:justify-self-end sm:text-right">{children}</div>
    </div>
  );
}

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-panel disabled:opacity-50 ${checked ? "border-accent bg-accent" : "border-edge bg-fill"}`}
    >
      <span className={`inline-block h-3.5 w-3.5 rounded-full bg-panel shadow-hair transition-transform duration-150 ease-out motion-reduce:transition-none ${checked ? "translate-x-[18px]" : "translate-x-[3px]"}`} />
    </button>
  );
}

export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useTeam((x) => x.settings);
  const demo = useTeam((x) => x.demo);
  const version = useTeam((x) => x.meta?.version);
  const workspace = useTeam((x) => x.meta?.workspace);
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [model, setModel] = useState("");
  const [iterations, setIterations] = useState("");
  const [confirmYolo, setConfirmYolo] = useState(false);

  useEffect(() => {
    if (open && s) {
      setModel(s.model ?? "");
      setIterations(String(s.max_iterations ?? ""));
      setErrors({});
      setConfirmYolo(false);
    }
    // re-seeded when the dialog opens; later saves update the fields themselves
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const save = async (key: string, patch: SettingsPatch) => {
    setSaving(key);
    setErrors((e) => ({ ...e, [key]: null }));
    try {
      await team.saveSettings(patch);
    } catch (e) {
      setErrors((x) => ({ ...x, [key]: errorText(e) }));
    } finally {
      setSaving(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Settings" width="min(38rem, 94vw)">
      {!s ? (
        <p className="py-6 text-center text-13 text-muted">Settings load once the backend answers.</p>
      ) : (
        <div>
          <Row
            label="Auto-approve"
            error={errors.yolo}
            hint={
              confirmYolo ? (
                <span className="mt-1 block rounded-panel border border-err/40 bg-err-tint p-2.5 text-fg">
                  This skips <strong>every</strong> approval card, high-risk ones included. Code runs and files are written without asking.
                  <span className="mt-2 flex gap-2">
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setConfirmYolo(false);
                        void save("yolo", { yolo: true });
                      }}
                    >
                      Turn it on
                    </Button>
                    <Button size="sm" variant="ghost" autoFocus onClick={() => setConfirmYolo(false)}>
                      Keep asking me
                    </Button>
                  </span>
                </span>
              ) : (
                "Off by default. When on, side-effecting steps run without an approval card and a banner stays on screen."
              )
            }
          >
            <Switch label="Auto-approve" checked={s.yolo} disabled={saving === "yolo"} onChange={(v) => (v ? setConfirmYolo(true) : void save("yolo", { yolo: false }))} />
          </Row>

          <Row label="Model" error={errors.model} hint={s.endpoint ? `Recorded and shown; calls go to ${s.endpoint}.` : "The model name recorded with each run."}>
            <Input value={model} aria-label="Model" aria-invalid={!!errors.model} onChange={(e) => setModel(e.target.value)} onBlur={() => model.trim() && model !== s.model && void save("model", { model: model.trim() })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
          </Row>

          <Row label="Steps per specialist" error={errors.max_iterations} hint="The most iterations one specialist may take before it stops.">
            <Input
              type="number"
              min={1}
              max={500}
              value={iterations}
              aria-label="Steps per specialist"
              aria-invalid={!!errors.max_iterations}
              className="tabular-nums"
              onChange={(e) => setIterations(e.target.value)}
              onBlur={() => {
                const n = Number(iterations);
                if (!Number.isFinite(n) || n < 1) return setErrors((x) => ({ ...x, max_iterations: "Enter a whole number of 1 or more." }));
                if (n !== s.max_iterations) void save("max_iterations", { max_iterations: n });
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </Row>

          <Row label="Reasoning effort" error={errors.effort} hint="How hard the model thinks before it acts.">
            <Select value={s.effort ?? ""} aria-label="Reasoning effort" onChange={(e) => void save("effort", { effort: e.target.value || null })}>
              <option value="">default</option>
              {(s.effort_levels ?? []).map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
          </Row>

          <Row label="Default team shape" error={errors.pattern} hint="“auto” lets the lead decide from the request. The composer can override it for one message.">
            <Select value={s.pattern} aria-label="Default team shape" onChange={(e) => void save("pattern", { pattern: e.target.value })}>
              {(s.patterns ?? []).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </Select>
          </Row>

          <Row label="Long-term memory" error={errors.memory} hint={`Specialists read and write the shared memory${s.memory_note ? ` (${s.memory_note})` : ""}.`}>
            <Switch label="Long-term memory" checked={s.memory} disabled={saving === "memory"} onChange={(v) => void save("memory", { memory: v })} />
          </Row>

          <Row label="Verbose activity log" error={errors.verbose} hint="Also show model calls, usage and other bookkeeping events in the log.">
            <Switch label="Verbose activity log" checked={s.verbose} disabled={saving === "verbose"} onChange={(v) => void save("verbose", { verbose: v })} />
          </Row>

          <p className="pt-3 font-mono text-10 leading-[15px] text-faint">
            {demo ? "sample backend" : API_LABEL}
            {version ? ` · version ${version}` : ""}
            {workspace ? ` · workspace ${workspace}` : ""}
          </p>
        </div>
      )}
    </Dialog>
  );
}
