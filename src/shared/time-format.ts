// Durations as the monitor prints them. Three copies had grown apart, so the
// shared function keeps each caller's format:
// - "elapsed" (default): floors to seconds, switches to hours from 60
//   minutes, and does not pad seconds (`1m 5s`, `1h 2m`).
// - "clock": floors to seconds, never shows hours, and pads seconds
//   (`1m 05s`, `61m 01s`).
// - "rounded": like "clock", but rounds to the nearest second.
// "elapsed" and "clock" show "—" for negative or non-finite inputs.
// The journal's "rounded" style skips non-numbers and formats all numbers,
// including negative values, NaN and infinities, as before.
export type DurationStyle = "elapsed" | "clock" | "rounded";

export function duration(
  ms: unknown,
  style: DurationStyle = "elapsed",
): string {
  if (style === "rounded" && typeof ms !== "number") return "";
  const value = ms as number;
  if (style !== "rounded" && (!Number.isFinite(value) || value < 0)) return "—";
  const seconds =
    style === "rounded" ? Math.round(value / 1000) : Math.floor(value / 1000);
  if (style === "elapsed") {
    if (!Number.isFinite(seconds) || seconds < 0) return "—";
    const minutes = Math.floor(seconds / 60);
    if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
    return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
  }
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}
