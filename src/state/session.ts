// The watch session model and optional data projected for the monitor.

import type {
  ContextWindow,
  SessionRecord,
  Group as WireGroup,
  Worktree as WireWorktree,
  WorktreeChanges as WireWorktreeChanges,
} from "@losoft/taube/contract";
import type { WorkflowContext } from "./workflow-sessions.ts";

// The monitor also reads streams of Taube CLIs older and newer than the
// contract it was built with. Loose keeps the shape of a contract type and
// widens its string values, so that an unknown value is displayed, not
// rejected. The `type` tag stays narrow so that unions still discriminate.
export type Loose<T> = T extends string
  ? string
  : T extends readonly (infer Item)[]
    ? Loose<Item>[]
    : T extends object
      ? { [Key in keyof T]: Key extends "type" ? T[Key] : Loose<T[Key]> }
      : T;

export type Session = Loose<Pick<SessionRecord, "id" | "target" | "status">>;

export type WorktreeChanges = WireWorktreeChanges;

export type GroupMembership = WireGroup;

export type ReportedCost = { amount: number; currency: string };

export type RepositoryProvenance = {
  id?: string;
  source?: string;
  sourceDirty?: boolean;
};

export type RepositoryDelivery = {
  mode?: string;
  status?: string;
  ref?: string;
  oid?: string;
  headOid?: string;
  uncommitted?: number;
  updatedAt?: string;
  partial?: boolean;
  errorCode?: string;
};

export type MonitorWorktree = Pick<
  WireWorktree,
  | "path"
  | "branch"
  | "base"
  | "baseRef"
  | "dirtyAtStart"
  | "rootSessionId"
  | "changes"
  | "changesSeq"
  | "changesError"
> & {
  repository?: RepositoryProvenance;
  delivery?: RepositoryDelivery;
};

export type MonitorSession = Session & {
  // Live watches use (host, rawId) as id; CLI commands and details use rawId.
  rawId?: string;
  masterGeneration?: string;
  originHostname?: string;
  stale?: boolean;
  workflow?: { runId: string; step: string };
  workflowContext?: WorkflowContext;
  acpSessionId?: string;
  resumedFromSessionId?: string;
  // All known branches and, when projected, the selected branch in run order.
  conversationRunIds?: string[];
  currentPathIds?: string[];
  requestId?: string;
  // Worktree root and cwd recorded when Taube was invoked.
  dispatcherProject?: string;
  dispatcherCwd?: string;
  dispatcher?: string;
  host?: string;
  group?: GroupMembership;
  caller?:
    | { host: string; conversationId: string; source?: string }
    | { host?: undefined; conversationId?: undefined; source: "unknown" };
  cwd?: string;
  worktree?: MonitorWorktree;
  repositoryFailureCode?: string;
  sessionMode?: SessionRecord["sessionMode"];
  // The effective Taube permission mode of this run, such as caller or deny.
  permissionMode?: string;
  // Taube marks a live caller-mode run while a permission request waits.
  permissionPending?: SessionRecord["permissionPending"];
  // Turns of this run that an interrupt cancelled. Absent when none.
  interrupted?: { outcome?: string }[];
  contextWindow?: ContextWindow & { cost?: ReportedCost };
  lastActivityAt?: string;
  startedAt?: string;
  queuedAt?: string;
  runStartedAt?: string | null;
  timing?: { slotWaitMs?: number };
  queue?: { position: number };
  finishedAt?: string;
  exitCode?: number;
  model?: string;
  confirmedModel?: string;
  confirmedAt?: string;
  effort?: string;
  requestedModel?: string;
  requestedEffort?: string;
};
