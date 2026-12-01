import { execFileSync } from "node:child_process";

export interface PullRequest {
  state: string;
  title: string;
  base: { ref: string; sha: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
}

export function api(endpoint: string, body?: unknown): string {
  const options = body === undefined ? [] : ["--input", "-"];
  return execFileSync("gh", ["api", endpoint, ...options], {
    input: JSON.stringify(body),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

export function packageSource(repository: string, sha: string): string {
  const file = JSON.parse(
    api(`${repository}/contents/package.json?ref=${sha}`),
  );
  return decodeContent(file);
}

export function decodeContent(file: { content: string; encoding: string }) {
  if (file.encoding !== "base64")
    throw new Error("Expected base64 file content");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    Buffer.from(file.content, "base64"),
  );
}
