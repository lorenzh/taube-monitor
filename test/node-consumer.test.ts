import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

function workflow(name: string) {
  return parse(
    readFileSync(
      join(import.meta.dir, "../.github/workflows", `${name}.yml`),
      "utf8",
    ),
  );
}

const readOnly = { contents: "read" };
const shared = "./.github/workflows/node-consumer.yml";
const head = `\${{ github.event.pull_request.head.sha }}`;

test("PR CI packs the head once and sends one archive to the read-only matrix", () => {
  const ci = workflow("ci");
  expect(ci.on.pull_request.branches).toEqual(["main"]);
  const { candidate, consumer, test: checks } = ci.jobs;
  expect(checks.name).toBe("Check and test");
  expect(candidate.if).toBe("github.event_name == 'pull_request'");
  expect(candidate.permissions).toEqual(readOnly);
  expect(candidate.env).toEqual({
    EXPECTED_HEAD: head,
    ARTIFACT: `taube-monitor-pr-${head}-\${{ github.run_attempt }}`,
  });
  const [checkout, , pack, upload] = candidate.steps;
  expect(checkout.with).toEqual({ ref: head, "persist-credentials": false });
  expect(pack.run.match(/npm pack\b/g)).toHaveLength(1);
  expect(pack.run).toMatch(
    /bun install --frozen-lockfile[\s\S]*gitHead="\$EXPECTED_HEAD"[\s\S]*bun run build[\s\S]*npm pack --ignore-scripts[\s\S]*verify-archive\.mjs/,
  );
  expect(upload.with).toMatchObject({
    name: `\${{ env.ARTIFACT }}`,
    path: `\${{ runner.temp }}/candidate/taube-monitor.tgz`,
    "if-no-files-found": "error",
  });
  expect(consumer).toEqual({
    name: "Verify PR candidate",
    if: candidate.if,
    needs: "candidate",
    permissions: readOnly,
    uses: shared,
    with: {
      head,
      artifact: `\${{ needs.candidate.outputs.artifact }}`,
      integrity: `\${{ needs.candidate.outputs.integrity }}`,
      version: `\${{ needs.candidate.outputs.version }}`,
      dependency: "next",
    },
  });
});

test("consumers check out the specified head and verify the same run's archive without rebuilding", () => {
  const matrix = workflow("node-consumer");
  expect(Object.keys(matrix.on)).toEqual(["workflow_call"]);
  expect(matrix.permissions).toEqual(readOnly);
  expect(Object.keys(matrix.jobs)).toEqual(["consumer"]);
  const job = matrix.jobs.consumer;
  expect(job.permissions).toEqual(readOnly);
  expect(job.strategy).toEqual({
    "fail-fast": false,
    matrix: { os: ["ubuntu-latest", "windows-latest"] },
  });
  expect(job["runs-on"]).toBe(`\${{ matrix.os }}`);
  const [checkout, node, download, , windows, verify] = job.steps;
  expect(checkout.with).toEqual({
    ref: `\${{ inputs.head }}`,
    "persist-credentials": false,
  });
  expect(node.with["node-version"]).toBe("22.13.0");
  expect(download.with).toEqual({
    name: `\${{ inputs.artifact }}`,
    path: `\${{ runner.temp }}/consumer`,
  });
  expect(windows.if).toBe("runner.os == 'Windows'");
  expect(windows.run).toContain("pywinpty");
  expect(verify.env).toEqual({
    ARCHIVE_NAME: `\${{ inputs.artifact }}`,
    INTEGRITY: `\${{ inputs.integrity }}`,
    EXPECTED_VERSION: `\${{ inputs.version }}`,
    EXPECTED_HEAD: `\${{ inputs.head }}`,
    DEPENDENCY: `\${{ inputs.dependency }}`,
  });
  expect(verify.run).toContain(".github/scripts/node-consumer.py");
  expect(JSON.stringify(job)).not.toMatch(/setup-bun|npm pack|npm publish/);
});

test("only the release pack feeds publication, after both release consumers succeed", () => {
  const release = workflow("prepare-patch");
  expect(release.on.pull_request).toBeUndefined();
  const { pack, consumer, publish } = release.jobs;
  const artifact = `taube-monitor-npm-\${{ github.sha }}`;
  expect(pack.steps.at(-1).with.name).toBe(artifact);
  expect(consumer).toEqual({
    needs: "pack",
    permissions: readOnly,
    uses: shared,
    with: {
      head: `\${{ github.sha }}`,
      artifact,
      integrity: `\${{ needs.pack.outputs.integrity }}`,
      version: `\${{ needs.pack.outputs.version }}`,
      dependency: `\${{ needs.pack.outputs.dependency }}`,
    },
  });
  expect(publish.needs).toEqual(["pack", "consumer"]);
  expect(publish.if).toBe(
    "needs.pack.result == 'success' && needs.consumer.result == 'success'",
  );
  expect(publish.steps.at(-2).with.name).toBe(artifact);
  expect(publish.steps.at(-1).env.INTEGRITY).toBe(consumer.with.integrity);
});
