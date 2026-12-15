import { expect, test } from "bun:test";
import { createDashboard } from "../src/dashboard.ts";
import type { MonitorSession } from "../src/state/session.ts";

function inspect(used: number | undefined, width: number) {
  const ui = createDashboard();
  const session: MonitorSession = {
    id: "local-example",
    acpSessionId: "acp-example",
    target: "test",
    status: "completed",
    ...(used === undefined ? {} : { contextWindow: { used, size: 100 } }),
  };
  const other: MonitorSession = {
    ...session,
    id: "local-other",
    status: "running",
    contextWindow: { used: 50, size: 100 },
  };
  const render = () =>
    Bun.stripANSI(ui.render([other, session], "Offline", width, 60, 0));
  render();
  ui.key("down");
  ui.key("right");
  expect(ui.inspectedSessionId()).toBe(session.id);
  return render();
}

test("draws reported context occupancy with visible capacity and exact values", () => {
  for (const width of [32, 80, 120]) {
    for (const used of [0, 25, 100, 120]) {
      const frame = inspect(used, width);
      const line = frame.split("\n").find((row) => row.includes("Context"));
      expect(line).toContain(`Context  ${used}%`);
      const chart = /[━┄]{8,}/u.exec(line ?? "")?.[0];
      if (width >= 80) {
        expect(chart).toBeDefined();
        if (!chart) throw new Error("Missing context gauge");
        expect(chart.split("━").length - 1).toBe(
          Math.round(Math.min(1, used / 100) * chart.length),
        );
        expect(line).toContain(`${used} / 100 tokens`);
      } else {
        expect(chart).toBeUndefined();
      }
      const text = frame.replace(/│|\s+/gu, " ").replace(/ +/g, " ");
      expect(text).toContain(`${used} / 100 tokens`);
      expect(
        frame.split("\n").every((line) => Bun.stringWidth(line) <= width),
      ).toBe(true);
    }
    const missing = inspect(undefined, width);
    expect(missing).toMatch(/Context +—/);
    expect(missing).not.toMatch(/[━┄]{8,}/u);
  }
});
