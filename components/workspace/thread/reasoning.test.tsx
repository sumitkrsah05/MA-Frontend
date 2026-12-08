import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SessionStep } from "@/lib/api";
import { stepLabel } from "@/lib/toolMeta";
import { emptyArtifacts, type Turn } from "@/lib/workspace";

// PlanLine reads the workspace UI context; only openCode is touched here
vi.mock("@/components/workspace/context", async () => {
  const actual = await vi.importActual<typeof import("@/components/workspace/context")>("@/components/workspace/context");
  return { ...actual, useWorkspaceUi: () => ({ openCode: vi.fn() }) };
});

import { thinkingRows } from "./thinking";
import { PlanLine, ReasoningDisclosure } from "./rows";
import { StepTimeline } from "@/components/step-timeline";

const LONG = "The user wants revenue by region. ".repeat(20).trim();

function step(kind: SessionStep["kind"], data: Record<string, unknown>, time = 1): SessionStep {
  return { kind, time, data };
}

function turn(steps: SessionStep[]): Turn {
  return { id: "t1", parentId: null, prompt: "q", jobId: "j", sessionId: "s", status: "complete", steps, artifacts: emptyArtifacts(), startedAt: 0 };
}

const reasoned = [
  step("reasoning", { step: 1, text: "First, load the CSV and look at its columns." }, 1),
  step("plan", { step: 1, text: "Load sales.csv" }, 2),
  step("tool_call", { step: 1, tool: "load_csv", input: { path: "sales.csv" } }, 3),
  step("tool_result", { step: 1, tool: "load_csv", result: "Loaded 'sales'" }, 4),
  step("reasoning", { step: 2, text: LONG }, 5),
  step("tool_call", { step: 2, tool: "plot_column" }, 6),
];

describe("stepLabel", () => {
  it("labels a reasoning step as thinking", () => {
    expect(stepLabel(step("reasoning", { step: 3, text: "…" }))).toBe("thinking…");
  });
});

describe("thinkingRows with reasoning", () => {
  it("turns each reasoning step into a settled muted 'thinking…' row, in order", () => {
    const rows = thinkingRows(reasoned);
    expect(rows.map((r) => r.label === "thinking…" || r.label === "planning…" ? r.label : "tool")).toEqual(["thinking…", "planning…", "tool", "thinking…", "tool"]);
    const thought = rows.filter((r) => r.label === "thinking…");
    expect(thought).toHaveLength(2);
    for (const r of thought) expect(r).toMatchObject({ active: false, tone: "muted", icon: "thought" });
    // the open tool call after the second reasoning step is still the active row
    expect(rows.at(-1)).toMatchObject({ active: true });
    expect(rows[2]).toMatchObject({ active: false });
  });

  it("is unchanged for a feed without reasoning", () => {
    const plain = reasoned.filter((s) => s.kind !== "reasoning");
    expect(thinkingRows(plain).some((r) => r.label === "thinking…")).toBe(false);
  });
});

describe("ReasoningDisclosure", () => {
  it("renders nothing when the turn has no reasoning step", () => {
    const { container } = render(<ReasoningDisclosure turn={turn(reasoned.filter((s) => s.kind !== "reasoning"))} lineage={false} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: /thinking/i })).toBeNull();
  });

  it("is collapsed by default with the first text, and expands to every step, numbered", () => {
    render(<ReasoningDisclosure turn={turn(reasoned)} lineage={false} />);
    const toggle = screen.getByRole("button", { name: /thinking/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("First, load the CSV");
    expect(screen.queryByRole("list", { name: "Model reasoning" })).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const items = screen.getByRole("list", { name: "Model reasoning" }).querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("step 1");
    expect(items[0]).toHaveTextContent("First, load the CSV and look at its columns.");
    expect(items[1]).toHaveTextContent("step 2");
  });
});

describe("PlanLine", () => {
  it("shows the plan text, never the reasoning", () => {
    render(<PlanLine turn={turn(reasoned)} lineage={false} />);
    expect(screen.getByRole("button", { name: /Load sales\.csv/ })).toBeInTheDocument();
    expect(screen.queryByText(/First, load the CSV/)).toBeNull();
  });

  it("falls back to the tool summary, not the reasoning, when there is no plan", () => {
    render(<PlanLine turn={turn(reasoned.filter((s) => s.kind !== "plan"))} lineage={false} />);
    expect(screen.getByText(/Ran 2 tools/)).toBeInTheDocument();
    expect(screen.queryByText(/First, load the CSV/)).toBeNull();
  });
});

describe("StepTimeline with reasoning", () => {
  it("labels the step 'thinking' and clamps long text behind show all", () => {
    render(<StepTimeline steps={[reasoned[4]]} />);
    expect(screen.getByText("thinking")).toBeInTheDocument();
    const more = screen.getByRole("button", { name: "show all" });
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "collapse" })).toBeInTheDocument();
  });
});
