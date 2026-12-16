// Project the additive Taube 0.9.0 watch fields (lorenzh/taube#287) while
// Monitor still builds against the older published contract.
import type {
  RepositoryDelivery,
  RepositoryProvenance,
} from "../state/session.ts";
import { isObject } from "./values.ts";

function matchingText(value: unknown, pattern: RegExp) {
  return typeof value === "string" && pattern.exec(value)?.[0] === value
    ? value
    : undefined;
}

const token = /^[a-z0-9][a-z0-9_.-]*$/iu;
const ref = /^[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/iu;
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu;

export function recordedRepository(
  value: unknown,
): RepositoryProvenance | undefined {
  if (!isObject(value)) return;
  // Only an opaque ID and provenance flags are needed. The URL can be private.
  return {
    id: matchingText(value.id, token),
    source: matchingText(value.source, token),
    sourceDirty:
      typeof value.sourceDirty === "boolean" ? value.sourceDirty : undefined,
  };
}

export function recordedDelivery(
  value: unknown,
): RepositoryDelivery | undefined {
  if (!isObject(value)) return;
  const { uncommitted } = value;
  return {
    mode: matchingText(value.mode, token),
    status: matchingText(value.status, token),
    ref: matchingText(value.ref, ref),
    oid: matchingText(value.oid, oid),
    headOid: matchingText(value.headOid, oid),
    uncommitted:
      typeof uncommitted === "number" &&
      Number.isSafeInteger(uncommitted) &&
      uncommitted >= 0
        ? uncommitted
        : undefined,
    updatedAt: matchingText(
      value.updatedAt,
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u,
    ),
    partial: typeof value.partial === "boolean" ? value.partial : undefined,
    errorCode: matchingText(value.errorCode, token),
  };
}

export function recordedRepositoryFailure(value: unknown) {
  if (!isObject(value)) return;
  // The typed code is public. The fix argv may contain repository URLs.
  return matchingText(value.code, /^(?:git_missing|repo_[a-z0-9_]+)$/u);
}
