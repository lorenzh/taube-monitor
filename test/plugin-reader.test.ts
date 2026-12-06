import { expect, test } from "bun:test";
import { reader } from "../plugins/taube-monitor/hooks/reader";

test("plugin lists unknown session statuses and skips invalid IDs", async () => {
  const sessions = [
    { id: "running-session", status: "running" },
    { id: "queued-session", status: "queued" },
    { id: "completed-session", status: "completed" },
    { id: "invalid/session", status: "running" },
  ].map((session) => ({ ...session, dispatcher: "claude:synthetic" }));
  const monitor = await reader(
    {
      session: {
        id: async () => "synthetic",
        cwd: async () => "/sample/project",
      },
      env: { get: async () => undefined },
      process: {
        run: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({ sessions }),
          stderr: "",
          isStdoutTruncated: false,
          isStderrTruncated: false,
        }),
      },
    },
    "linux",
  );
  const overview = await monitor?.sessions();
  expect(overview).toMatchObject({ total: 3, running: 1 });
  expect(overview?.rows.map(({ id, status }) => ({ id, status }))).toEqual([
    { id: "running-session", status: "running" },
    { id: "queued-session", status: "queued" },
    { id: "completed-session", status: "completed" },
  ]);
});
