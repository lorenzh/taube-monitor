import { widthOf } from "./terminal-chrome.ts";

export const dateTimeFormats = [
  { value: "system", label: "System default" },
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "de-DE", label: "German" },
] as const;
export type DateTimeFormat = (typeof dateTimeFormats)[number]["value"];

export function localCalendarDay(date: Date) {
  return (
    date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate()
  );
}

function systemTimeLocale() {
  // Bun's default Intl locale can ignore POSIX locale environment variables.
  const { LC_ALL, LC_TIME, LANG } = process.env;
  const locale = (LC_ALL || LC_TIME || LANG)?.split(/[.@]/u, 1)[0];
  if (!locale || locale === "C" || locale === "POSIX") return undefined;
  try {
    return Intl.getCanonicalLocales(locale.replaceAll("_", "-"))[0];
  } catch {
    return undefined;
  }
}

export function createTimestampDisplay(format: DateTimeFormat = "system") {
  const locale = format === "system" ? systemTimeLocale() : format;
  const date = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const time = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
  const preciseTime = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  const sample = new Date(2026, 11, 22, 22, 22);
  const separator = " · ";

  function display(
    stamp: string | null | undefined,
    today?: number,
    seconds = false,
  ) {
    const instant = new Date(stamp ?? "");
    if (!Number.isFinite(instant.getTime())) return "—";
    const clock = (seconds ? preciseTime : time)
      .format(instant)
      .replace(/\p{Bidi_Control}/gu, "");
    return today !== undefined && localCalendarDay(instant) !== today
      ? date.format(instant).replace(/\p{Bidi_Control}/gu, "") +
          separator +
          clock
      : clock;
  }

  return {
    display,
    clockWidth: widthOf(time.format(sample)),
    dateWidth: widthOf(date.format(sample) + separator),
  };
}

export type TimestampDisplay = ReturnType<typeof createTimestampDisplay>;
