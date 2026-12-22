import type { WorkflowDetail, WorkflowStep } from "../state/workflow-detail.ts";
import { graphWindow } from "../state/workflow-graph.ts";
import { clean, clip, pad, paint, widthOf } from "../terminal-chrome.ts";
import { box, centered, edge, stepName } from "./workflow-box.ts";
import { spreadRows } from "./workflow-spread.ts";

type Row = { text: string; name?: string; focus?: boolean };
type Site = { width: number; top: boolean; bottom: boolean; depth: number };

export function graphCount(
  detail: WorkflowDetail,
  count: string,
  width: number,
) {
  const view = graphWindow(detail, width + 4);
  detail.window = view;
  const path = detail.selected ? `selected ${clean(detail.selected)}` : "";
  let range = "";
  if (view && view.total > view.size)
    range = `elements ${view.first}–${view.first + view.size - 1} of ${view.total}`;
  const budget = width - 36;
  const fields = [count, path, range].filter(Boolean);
  while (fields.length > 1 && widthOf(fields.join(" · ")) > budget)
    fields.shift();
  return clip(fields.join(" · "), Math.max(0, budget));
}

function loopBody(
  detail: WorkflowDetail,
  step: WorkflowStep,
  children: WorkflowStep[],
) {
  const rounds = children.filter((s) => s.kind === "round");
  const selected = detail.selected;
  const round =
    rounds.find(
      (r) => selected === r.path || selected?.startsWith(`${r.path}.`),
    ) ??
    rounds.find((r) => r.path === `${step.path}#${step.round}`) ??
    rounds.findLast((r) => r.status !== "pending") ??
    rounds[0];
  const body = round
    ? round.children.flatMap((p) => detail.steps.get(p) ?? [])
    : children;
  const n = round?.path.split("#").at(-1) ?? step.round ?? 1;
  const max = step.max ? ` of ${step.max}` : "";
  return { body, round, label: `${stepName(step)} · round ${n}${max}` };
}

function backEdge(rows: Row[], width: number) {
  const first = rows.findIndex((r) => r.name);
  const last = rows.findLastIndex((r) => r.name);
  if (first < 0) return;
  const end = Math.min(rows.length - 1, Math.max(first + 2, last + 1));
  const mid = Math.floor((first + end) / 2);
  for (let i = first; i <= end; i++) {
    let arrow = "│";
    if (i === first) arrow = "◀─────┐";
    else if (i === end) arrow = "──────┘";
    else if (i === mid) arrow = "│ next";
    else if (i === mid + 1) arrow = "│ round";
    const column = i === first || i === end ? width : width + 6;
    rows[i].text = pad(rows[i].text, column) + paint(arrow, "accent");
  }
}

function frameEdges(width: number, active: boolean, label: string) {
  const horizontal = active ? "═" : "─";
  const middle = Math.floor(width / 2);
  const caption = ` ${clip(label, width - middle - 4)} `;
  const lead = `${horizontal.repeat(middle - 1)}┼`;
  const tail =
    horizontal.repeat(width - middle - 2 - widthOf(caption)) + caption;
  return {
    head: (active ? "╔" : "╭") + lead + tail + (active ? "╗" : "╮"),
    foot:
      (active ? "╚" : "╰") +
      lead +
      horizontal.repeat(width - middle - 2) +
      (active ? "╝" : "╯"),
  };
}
function frame(
  detail: WorkflowDetail,
  step: WorkflowStep,
  site: Site,
  now: number,
) {
  const children = step.children.flatMap((p) => detail.steps.get(p) ?? []);
  const loop = step.kind === "loop";
  const { body, round, label } = loop
    ? loopBody(detail, step, children)
    : {
        body: children,
        round: undefined,
        label: `${stepName(step)} · workflow`,
      };
  const wide = body.some((s) => s.children.length);
  const arrow = loop && !wide && site.width >= 56;
  const width = wide ? site.width : Math.min(56, site.width);
  const inner = arrow ? 28 : width - 4;
  const active =
    detail.selected === step.path || detail.selected === round?.path;
  const tone = active ? "accent" : "edge";
  const { head, foot } = frameEdges(width, active, label);
  const rows: Row[] = [
    {
      text: centered(paint(head, tone), site.width),
      name: stepName(step),
      focus: active,
    },
  ];
  const nested = sequence(
    detail,
    body,
    { width: inner, depth: site.depth + 1, top: true, bottom: true },
    now,
  );
  if (!nested.length) nested.push({ text: centered("○ pending", inner) });
  if (arrow) backEdge(nested, inner);
  else if (loop) nested.push({ text: paint("◀ next round", "accent") });

  const side = paint(active ? "║" : "│", tone);
  for (const row of nested) {
    const content = " ".repeat(Math.floor((width - inner) / 2) - 1) + row.text;
    rows.push({
      ...row,
      text: centered(side + pad(content, width - 2) + side, site.width),
    });
  }
  if (step.until) {
    const until = clip(`until: ${clean(step.until)}`, width - 6);
    rows.push({
      text: centered(side + pad(`  ${until}`, width - 2) + side, site.width),
    });
  }
  rows.push({ text: centered(paint(foot, tone), site.width) });
  return rows;
}

function node(
  detail: WorkflowDetail,
  step: WorkflowStep,
  site: Site,
  now: number,
): Row[] {
  const { width } = site;
  const active = detail.selected === step.path;
  if (width < 24 || site.depth > 12)
    return [
      {
        text: clip(clean(step.path), width),
        name: stepName(step),
        focus: active,
      },
    ];
  if (
    step.kind === "loop" ||
    (step.kind === "workflow" && step.children.length)
  )
    return frame(detail, step, site, now);
  if (step.kind === "spread" && step.children.length) {
    const index = step.children.includes(detail.selected ?? "") ? 3 : -1;
    return spreadRows(detail, step, width, now).map((text, i) => ({
      text,
      name: i === 0 ? stepName(step) : undefined,
      focus: i === index || (active && i === 0),
    }));
  }
  const size = Math.min(width, site.depth || step.kind === "agent" ? 28 : 24);
  return box(step, {
    ...site,
    selected: detail.selected,
    width: size,
    now,
  }).map((line, i) => ({
    text: centered(line, width),
    name: i === 1 ? stepName(step) : undefined,
    focus: active && i === 1,
  }));
}

function sequence(
  detail: WorkflowDetail,
  steps: WorkflowStep[],
  site: Site,
  now: number,
): Row[] {
  const rows: Row[] = [];
  for (const [index, step] of steps.entries()) {
    if (index || step.reads.length) {
      const label = step.reads
        .map((name) => (name.startsWith("$") ? name : `$${name}`))
        .join(", ");
      rows.push({ text: edge(step, site.width, label) });
    }
    const last = index === steps.length - 1;
    rows.push(
      ...node(
        detail,
        step,
        {
          ...site,
          top: site.top || !!index || !!step.reads.length,
          bottom: site.bottom || !last,
        },
        now,
      ),
    );
  }
  return rows;
}

function viewport(rows: Row[], width: number, height: number) {
  const focus = Math.max(
    0,
    rows.findIndex((r) => r.focus),
  );
  const start = Math.max(
    0,
    Math.min(rows.length - height, focus - Math.floor(height / 2)),
  );
  const visible = rows.slice(start, start + height).map((r) => r.text);
  if (height > 4 && start + height < rows.length) {
    const names = rows.slice(start + height - 1).flatMap((r) => r.name ?? []);
    if (names.length)
      visible[height - 1] = paint(
        centered(
          clip(`▼ ${names.length} more · ${names.join(", ")}`, width),
          width,
        ),
        "running",
      );
  }
  return visible;
}

export function workflowGraph(
  detail: WorkflowDetail,
  width: number,
  height: number,
  now = Date.now(),
) {
  if (height <= 0) return [];
  const roots = [...detail.steps.values()].filter((s) => !s.parent);
  if (!roots.length) return [clip("Waiting for workflow steps…", width)];
  const rows = sequence(
    detail,
    roots,
    { width, top: false, bottom: false, depth: 0 },
    now,
  );
  const value =
    detail.value?.path === detail.selected ? detail.value?.preview : undefined;
  const lines = viewport(rows, width, height - Number(!!value && height > 1));
  if (value && height > 1) lines.push(clip(clean(value), width));
  return lines;
}
