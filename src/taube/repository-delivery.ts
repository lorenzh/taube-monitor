// Project the additive Taube 0.9.0 watch fields (lorenzh/taube#287).
import type { Worktree as WireWorktree } from "@losoft/taube/contract";
import type {
  RepositoryDelivery,
  RepositoryProvenance,
} from "../state/session.ts";
import { isObject } from "./values.ts";

// Use the installed declaration when it has the field. The fallback covers
// the same public wire fields when building against the older package.
type WireField<Key extends string, Fallback> = Key extends keyof WireWorktree
  ? NonNullable<WireWorktree[Key]>
  : Fallback;

export type RepositoryWatchFields = {
  repository: WireField<
    "repository",
    {
      id: string;
      source: "url" | "local";
      url: string | null;
      sourceDirty?: boolean;
    }
  >;
  delivery: WireField<
    "delivery",
    {
      mode: "push" | "host";
      status: "pending" | "ready" | "pushed" | "fetched" | "failed";
      ref: string;
      uncommitted: number | null;
      updatedAt: string;
      partial: boolean;
    } & Record<"oid" | "headOid" | "errorCode", string | null>
  >;
};

// NDJSON is still untrusted. Check field names against the wire declaration
// without assuming that incoming values match it.
type WatchInput<T> = Partial<Record<keyof T, unknown>>;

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
  const {
    id,
    source,
    sourceDirty,
  }: WatchInput<RepositoryWatchFields["repository"]> = value;
  // Only an opaque ID and provenance flags are needed. The URL can be private.
  return {
    id: matchingText(id, token),
    source: matchingText(source, token),
    sourceDirty: typeof sourceDirty === "boolean" ? sourceDirty : undefined,
  };
}

export function recordedDelivery(
  value: unknown,
): RepositoryDelivery | undefined {
  if (!isObject(value)) return;
  const wire: WatchInput<RepositoryWatchFields["delivery"]> = value;
  const { uncommitted } = wire;
  return {
    mode: matchingText(wire.mode, token),
    status: matchingText(wire.status, token),
    ref: matchingText(wire.ref, ref),
    oid: matchingText(wire.oid, oid),
    headOid: matchingText(wire.headOid, oid),
    uncommitted:
      typeof uncommitted === "number" &&
      Number.isSafeInteger(uncommitted) &&
      uncommitted >= 0
        ? uncommitted
        : undefined,
    updatedAt: matchingText(
      wire.updatedAt,
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u,
    ),
    partial: typeof wire.partial === "boolean" ? wire.partial : undefined,
    errorCode: matchingText(wire.errorCode, token),
  };
}

export function recordedRepositoryFailure(value: unknown) {
  if (!isObject(value)) return;
  // The typed code is public. The fix argv may contain repository URLs.
  return matchingText(value.code, /^(?:git_missing|repo_[a-z0-9_]+)$/u);
}
