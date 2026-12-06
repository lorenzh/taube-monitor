import { expect, test } from "bun:test";
import { monitorKey } from "../src/monitor.ts";
import { createMonitorInput } from "../src/monitor-input.ts";

test("keeps keyboard and mouse events in order across every byte boundary", () => {
  const sequence =
    "/é🛩\x1b[<0;12;3M\x1b[D\x1b[<64;1;2M\x1b\x1b[C\x1b[<65;4;5M\x1b[Z\x7f\r\x03q";
  const bytes = Buffer.from(sequence);
  for (let split = 0; split <= bytes.length; split++) {
    const actions: unknown[] = [];
    let searching = false;
    const input = createMonitorInput(
      (text, key) => {
        const action = monitorKey(text, key, searching);
        if (action) actions.push(action);
        if (action === "/") searching = true;
        if (action === "text:🛩") searching = false;
      },
      (event) => actions.push(event),
    );
    try {
      input.write(bytes.subarray(0, split));
      input.write(bytes.subarray(split));
      expect(actions).toEqual([
        "/",
        "text:é",
        "text:🛩",
        { kind: "click", x: 12, y: 3 },
        "left",
        { kind: "wheelUp", x: 1, y: 2 },
        "right",
        { kind: "wheelDown", x: 4, y: 5 },
        "previoustab",
        "enter",
        "interrupt",
        "quit",
      ]);
    } finally {
      input.close();
    }
  }
});

test("drops unsupported SGR reports without forwarding their bytes to readline", () => {
  const keys: (string | undefined)[] = [];
  const mouse: unknown[] = [];
  const input = createMonitorInput(
    (text) => keys.push(text),
    (event) => mouse.push(event),
  );
  const reports = [
    "0;2;3m", // Release
    "3;2;3M", // Release using the legacy button code
    ...[1, 2, 4, 8, 16, 32, 66, 67, 68, 128].map((button) => `${button};2;3M`),
    "0;0;3M",
    "0;2;0M",
    "0;9007199254740992;3M",
    "0;;3M",
  ];
  try {
    for (const byte of Buffer.from(`a\x1b[<${reports.join("\x1b[<")}b`)) {
      input.write(Buffer.of(byte));
    }
    expect(keys).toEqual(["a", "b"]);
    expect(mouse).toEqual([]);
  } finally {
    input.close();
  }
});

test("handles Escape next to a mouse report and on its own", async () => {
  const actions: unknown[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  const input = createMonitorInput(
    (text, key) => {
      actions.push(monitorKey(text, key, true));
      if (actions.length === 4) resolve();
    },
    (event) => actions.push(event),
  );
  try {
    input.write("\x1b");
    input.write("\x1b[<0;1;1M\x7f\x1b");
    await promise;
    expect(actions).toEqual([
      "escape",
      { kind: "click", x: 1, y: 1 },
      "backspace",
      "escape",
    ]);
  } finally {
    input.close();
  }
});
