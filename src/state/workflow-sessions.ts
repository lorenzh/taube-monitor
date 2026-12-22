import type { MonitorSession } from "./session.ts";
import type { GroupEntry } from "./session-groups.ts";
import type { WorkflowDetail } from "./workflow-detail.ts";

// Only members of this local run are candidates. A matching ACP ID alone
// cannot establish which execution sent a prompt.
export function workflowAgents(group: GroupEntry, detail?: WorkflowDetail) {
  const paths = new Set<string>();
  const byId = new Map<string, MonitorSession>();
  const byStep = new Map<string, MonitorSession>();
  for (const event of detail?.events ?? []) {
    if (
      event.path &&
      (event.type === "step_started" || event.type === "dispatch_started")
    )
      paths.add(event.path);
  }
  for (const member of group.members) {
    if (!member.workflow) continue;
    byId.set(member.rawId ?? member.id, member);
    byStep.set(member.workflow.step, member);
    paths.add(member.workflow.step);
  }
  for (const step of detail?.steps.values() ?? [])
    if (step.sessionId) paths.add(step.path);
  return [...paths].flatMap((path) => {
    const step = detail?.steps.get(path);
    if (step && step.kind !== "agent") return [];
    const session = step?.sessionId
      ? byId.get(step.sessionId)
      : byStep.get(path);
    return session ? [{ session, path }] : [];
  });
}

type Note = { path: string; correction: boolean };
export type WorkflowContext = {
  name: string;
  path: string;
  label: string;
  caller?: string;
  prompts: Map<string, Note[]>;
};

function receipts(group: GroupEntry, detail?: WorkflowDetail) {
  const prompts = new Map<string, Note[]>();
  const byId = new Map(group.members.map((m) => [m.rawId ?? m.id, m]));
  const corrections = new Set<unknown>();
  for (const { path, type, data } of detail?.events ?? []) {
    if (type === "schema_retry" && data.requestId)
      corrections.add(data.requestId);
    if (!path || type !== "dispatch_finished" || data.promptDelivered === false)
      continue;
    const member =
      typeof data.sessionId === "string" && byId.get(data.sessionId);
    if (!member) continue;
    const notes = prompts.get(member.id) ?? [];
    notes.push({ path, correction: corrections.has(data.requestId) });
    prompts.set(member.id, notes);
  }
  return attributed(group, prompts, corrections);
}
function attributed(
  group: GroupEntry,
  prompts: Map<string, Note[]>,
  corrections: Set<unknown>,
) {
  for (const m of group.members) {
    if (!m.workflow || prompts.has(m.id)) continue;
    prompts.set(m.id, [
      { path: m.workflow.step, correction: corrections.has(m.requestId) },
    ]);
  }
  return prompts;
}

export function workflowContext(
  group: GroupEntry,
  session: MonitorSession,
  path: string,
  detail?: WorkflowDetail,
): WorkflowContext {
  const ancestor = group.members.find(
    (m) => m.id === session.resumedFromSessionId,
  );
  const parent = ancestor?.workflow?.step ?? detail?.steps.get(path)?.continues;
  const round = parent?.match(/#(\d+)\./)?.[1];
  const previous = round ? `round ${round}` : parent;
  return {
    path,
    name: group.name,
    caller: group.workflow?.callerHost,
    label:
      previous && previous !== path ? `${path} · continues ${previous}` : path,
    prompts: receipts(group, detail),
  };
}
