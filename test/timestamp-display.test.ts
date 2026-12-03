import { expect, test } from "bun:test";
import {
  createTimestampDisplay,
  localCalendarDay,
} from "../src/timestamp-display.ts";

test.each([
  ["en-US", "12/02/2026", "2:08 PM", "2:08:09 PM"],
  ["en-GB", "02/12/2026", "14:08", "14:08:09"],
  ["de-DE", "02.12.2026", "14:08", "14:08:09"],
] as const)(
  "formats dates and clocks for %s",
  (locale, date, time, precise) => {
    const { display } = createTimestampDisplay(locale);
    const started = new Date(2026, 11, 2, 14, 8, 9);
    const today = localCalendarDay(started);
    const yesterday = new Date(2026, 11, 3, 0, 0);
    const earlier = new Date(2027, 0, 1, 0, 0);
    expect(display(started.toISOString(), today)).toBe(time);
    expect(display(started.toISOString(), localCalendarDay(yesterday))).toBe(
      `${date} · ${time}`,
    );
    expect(
      display(started.toISOString(), localCalendarDay(earlier), true),
    ).toBe(`${date} · ${precise}`);
    expect(display("invalid", today)).toBe("—");
    expect(display(undefined, today)).toBe("—");
  },
);

test("system uses the process locale and the local calendar across UTC midnight", () => {
  const moduleUrl = new URL("../src/timestamp-display.ts", import.meta.url);
  const script = `
    import { createTimestampDisplay, localCalendarDay } from ${JSON.stringify(moduleUrl.href)};
    const { display } = createTimestampDisplay();
    const today = localCalendarDay(new Date("2026-12-03T02:00:00Z"));
    console.log(JSON.stringify([
      display("2026-12-02T23:00:00Z", today),
      display("2026-12-02T07:00:00Z", today),
    ]));
  `;
  const result = Bun.spawnSync([process.execPath, "-e", script], {
    env: {
      ...process.env,
      TZ: "America/Los_Angeles",
      LANG: "en_US.UTF-8",
      LC_TIME: "en_GB.UTF-8",
      LC_ALL: "de_DE.UTF-8",
    },
  });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString())).toEqual([
    "15:00",
    "01.12.2026 · 23:00",
  ]);
});
