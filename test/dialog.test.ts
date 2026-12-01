import { expect, test } from "bun:test";
import { dialogBounds, dialogMouse, overlayDialog } from "../src/dialog.ts";

test("centers dialogs and translates mouse coordinates relative to the visible border", () => {
  const box = dialogBounds(100, 40, 68, 18);
  expect(box).toEqual({ x: 16, y: 11, width: 68, height: 18 });
  for (const kind of ["click", "wheelUp", "wheelDown"] as const) {
    expect(dialogMouse({ kind, x: 16, y: 12 }, box)).toBeUndefined();
    expect(dialogMouse({ kind, x: 17, y: 12 }, box)).toEqual({
      kind,
      x: 1,
      y: 1,
    });
    expect(dialogMouse({ kind, x: 84, y: 29 }, box)).toEqual({
      kind,
      x: 68,
      y: 18,
    });
    expect(dialogMouse({ kind, x: 84, y: 30 }, box)).toBeUndefined();
  }
  expect(dialogBounds(21, 8, 68, 18)).toEqual({
    x: 0,
    y: 0,
    width: 21,
    height: 8,
  });
});

test("obscures the backing cells without leaving half a wide glyph", () => {
  const background = "\x1b[1m界abc界👩‍💻d\x1b[0m\n0123456789";
  const frame = overlayDialog(background, "hello", {
    x: 1,
    y: 0,
    width: 5,
    height: 1,
  });
  expect(Bun.stripANSI(frame)).toBe(" hello 👩‍💻d\n0123456789");
  expect(Bun.stringWidth(frame.split("\n")[0])).toBe(10);
});
