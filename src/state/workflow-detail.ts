import { graphMove, type SpreadWindow } from "./workflow-graph.ts";
import { WorkflowJournal } from "./workflow-journal.ts";
import type { WorkflowRun } from "./workflows.ts";
export type WorkflowEvent = {
  seq: number;
  epoch: number;
  at: string;
  type: string;
  path?: string;
  data: Record<string, unknown>;
};
export type WorkflowStep = {
  path: string;
  parent?: string;
  kind: string;
  status: string;
  children: string[];
  sessionId?: string;
  acpSessionId?: string;
  harness?: string;
  ms?: number;
  note?: string;
  item?: string;
  round?: number;
  attempts: number;
  reads: string[];
  until?: string;
  max?: number;
  continues?: string;
  when?: string;
  minOk?: number;
  startedAt?: string;
  failure?: string;
};
const views = ["Tree", "Graph", "Journal"] as const;
export class WorkflowDetail {
  run: WorkflowRun;
  steps = new Map<string, WorkflowStep>();
  events: WorkflowEvent[] = [];
  journal = new WorkflowJournal();
  throughSeq = 0;
  inputs: string[] = [];
  selected?: string;
  view: (typeof views)[number] = "Tree";
  manual = false;
  folds = new Map<string, boolean>();
  value?: { path: string; preview: string };
  notice?: string;
  pageSize = 8;
  window?: SpreadWindow;
  constructor(run: WorkflowRun) {
    this.run = run;
  }

  add(path: string, kind: string, parent?: string) {
    const old = this.steps.get(path);
    if (old) return old;
    const step: WorkflowStep = {
      path,
      kind,
      parent,
      status: "pending",
      children: [],
      reads: [],
      attempts: 0,
    };
    this.steps.set(path, step);
    if (parent) this.steps.get(parent)?.children.push(path);
    return step;
  }

  folded(step: WorkflowStep) {
    return (
      this.folds.get(step.path) ??
      (step.kind === "round" && step.status === "completed")
    );
  }

  visible(expanded = false) {
    const rows: WorkflowStep[] = [];
    const visit = (step: WorkflowStep) => {
      rows.push(step);
      if (!expanded && this.folded(step)) return;
      const children = step.children.map((p) => this.steps.get(p));
      const rounds = children.some((s) => s?.kind === "round");
      for (const child of children)
        if (child && (!rounds || child.kind === "round")) visit(child);
    };
    for (const step of this.steps.values()) if (!step.parent) visit(step);
    return rows;
  }

  follow() {
    if (this.manual) {
      if (!this.steps.size) return;
      // A template can disappear when its first execution arrives.
      if (this.visible(true).some((s) => s.path === this.selected)) {
        this.reveal(this.steps.get(this.selected ?? ""));
        return;
      }
      this.manual = false;
    }
    const { currentStep, failedPath, status } = this.run;
    const steps = [...this.steps.values()];
    const failed = steps.findLast((s) => s.status === "failed");
    const active = steps.findLast((s) => s.status === "running");
    const target =
      status === "failed"
        ? (failedPath ?? failed?.path)
        : (currentStep ?? active?.path);
    const step: WorkflowStep | undefined =
      this.steps.get(target ?? "") ?? steps[0];
    this.selected = step?.path;
    this.reveal(step);
  }
  private reveal(target: WorkflowStep | undefined) {
    let step = target;
    while (step?.parent) {
      if (this.folded(this.steps.get(step.parent) ?? step))
        this.folds.set(step.parent, false);
      step = this.steps.get(step.parent);
    }
  }

  updateSummary(run: WorkflowRun) {
    // The summary stream may lag the terminal detail event for this epoch.
    if (this.run.status === "running" || run.status !== "running")
      this.run = run;
  }
  private switchView() {
    if (this.view !== "Journal") this.journal.previous = this.view;
    if (this.view === "Journal") {
      this.journal.filter = undefined;
      this.journal.cursor = undefined;
    }
    this.view = views[(views.indexOf(this.view) + 1) % views.length];
  }
  private graphKey(key: string) {
    const next = graphMove(this, key);
    if (!next) return;
    this.selected = next.path;
    this.manual = true;
    this.value = undefined;
    let parent = next.parent;
    while (parent) {
      this.folds.set(parent, false);
      parent = this.steps.get(parent)?.parent;
    }
  }

  key(key: string) {
    if (key === "switchView") {
      this.switchView();
      return;
    }
    if (this.view === "Journal") return this.journal.key(this, key);
    if (this.view === "Graph") return this.graphKey(key);
    const rows = this.visible();
    const index = rows.findIndex((s) => s.path === this.selected);
    const step = rows[index];
    if (!step) return;
    const jumps: Record<string, number> = {
      home: 0,
      end: rows.length - 1,
      up: index - 1,
      down: index + 1,
      pageup: index - this.pageSize,
      pagedown: index + this.pageSize,
    };
    if (Object.hasOwn(jumps, key)) {
      this.selected =
        rows[Math.max(0, Math.min(rows.length - 1, jumps[key]))].path;
      this.value = undefined;
    } else if (key === "left" || key === "right") {
      if (step.children.length) this.folds.set(step.path, key === "left");
      else if (key === "left" && step.parent) this.selected = step.parent;
    } else return;
    this.manual = true;
  }
}
