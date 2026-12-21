// Display fields only. Workflow sessions keep their own IDs for actions.
export type WorkflowRun = {
  runId: string;
  name: string;
  status: string;
  dispatcher: string;
  startedAt: string;
  finishedAt?: string;
  cwd?: string;
  harnesses: string[];
  progress: string;
  currentStep?: string;
  dispatches: number;
  maxDispatches?: number;
  concurrency?: number;
  limit?: string;
  epoch?: number;
  file?: string;
  callerHost?: string;
  runTimeout?: number;
  retries?: number;
  corrections?: number;
  failedPath?: string;
  error?: string;
  ms?: number;
  demo?: boolean;
};

export function sampleWorkflows(now: number): WorkflowRun[] {
  const start = (age: number) => new Date(now - age * 1000).toISOString();
  const base = {
    dispatcher: "local",
    demo: true,
    callerHost: "claude",
    file: ".taube/workflows/review-fix.yaml",
    runTimeout: 7200,
    retries: 0,
    corrections: 1,
    cwd: "/work/catalog",
    startedAt: start(252),
    status: "running",
    harnesses: ["claude"],
    dispatches: 4,
    maxDispatches: 50,
  };
  return [
    {
      ...base,
      runId: "demo-1",
      name: "review-fix",
      currentStep: "rounds#2.review",
      progress: "round 2/3 · 4/50",
      harnesses: ["claude", "codex"],
    },
    {
      ...base,
      runId: "demo-2",
      name: "docs-audit",
      currentStep: "verify",
      progress: "verify 3/4 · 9/30",
      dispatches: 9,
      maxDispatches: 30,
    },
    {
      ...base,
      runId: "demo-3",
      name: "release-check",
      file: ".taube/workflows/release-check.yaml",
      retries: 1,
      corrections: 0,
      status: "failed",
      failedPath: "verify[1]",
      error: "Dispatch budget exhausted",
      limit: "maxDispatches",
      progress: "limit maxDispatches 30",
      dispatches: 30,
      maxDispatches: 30,
      startedAt: start(912),
      finishedAt: start(850),
    },
    {
      ...base,
      runId: "demo-4",
      name: "docs-audit",
      status: "completed",
      progress: "13 dispatches",
      dispatches: 13,
      startedAt: start(3100),
      finishedAt: start(3007),
    },
  ];
}
