import type { WorkflowDetail, WorkflowEvent } from "./workflow-detail.ts";

// Index the append-only public replay once. Retry refers to the previous
// attempt at this exact path in this epoch, even across interleaved siblings.
export class WorkflowJournal {
  private indexed = 0;
  private byStep = new Map<string, WorkflowEvent[]>();
  private last = new Map<string, WorkflowEvent>();
  private retried = new Map<number, WorkflowEvent>();
  cursor?: number;
  filter?: string;
  previous: "Graph" | "Tree" = "Tree";

  rows(events: WorkflowEvent[]) {
    for (; this.indexed < events.length; this.indexed++) {
      const event = events[this.indexed];
      const { path } = event;
      if (!path) continue;
      const rows = this.byStep.get(path) ?? [];
      rows.push(event);
      this.byStep.set(path, rows);
      this.indexRetry(event, path);
    }
    if (this.filter) return this.byStep.get(this.filter) ?? [];
    return events;
  }

  private indexRetry(event: WorkflowEvent, path: string) {
    const { type, epoch } = event;
    const key = `${epoch}/${path}`;
    if (type === "dispatch_finished") this.last.set(key, event);
    if (type === "retry") {
      const previous = this.last.get(key);
      if (previous) this.retried.set(event.seq, previous);
    }
    if (type === "dispatch_started" || type === "step_started")
      this.last.delete(key);
  }
  retryCause(seq: number) {
    const data = this.retried.get(seq)?.data;
    if (data?.promptDelivered === false) return "not delivered, so sent again";
    if (data?.promptDelivered === true) return "previous prompt delivered";
    return "delivery unknown";
  }

  key(detail: WorkflowDetail, key: string) {
    const rows = this.rows(detail.events);
    const end = rows.length - 1;
    const pos = this.cursor ?? end;
    if (key === "enter") {
      const path = rows[pos]?.path;
      if (!path || !detail.steps.has(path)) return;
      detail.selected = path;
      detail.manual = true;
      let parent = detail.steps.get(path)?.parent;
      while (parent) {
        detail.folds.set(parent, false);
        parent = detail.steps.get(parent)?.parent;
      }
      this.filter = undefined;
      this.cursor = undefined;
      detail.view = this.previous;
      return;
    }
    if (key === "f") {
      this.filter = this.filter ? undefined : detail.selected;
      this.cursor = undefined;
      return;
    }
    if (key === "end") {
      this.cursor = undefined;
      return;
    }
    const jumps: Record<string, number> = {
      home: 0,
      up: pos - 1,
      down: pos + 1,
      pageup: pos - detail.pageSize,
      pagedown: pos + detail.pageSize,
    };
    if (end >= 0 && Object.hasOwn(jumps, key))
      this.cursor = Math.max(0, Math.min(end, jumps[key]));
  }
}
