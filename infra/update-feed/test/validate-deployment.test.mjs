import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { prepareAssets } from "../prepare-assets.mjs";
import { validateDeploymentAssets } from "../validate-deployment.mjs";
import { createReleaseFixture, repository, tag } from "../test-support/helpers.mjs";

async function deploymentFixture(context) {
  const root = await mkdtemp(join(tmpdir(), "midorie-deployment-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const outputDirectory = join(root, "dist");
  await prepareAssets({ releaseDirectory: await createReleaseFixture(root), repository, tag, outputDirectory });
  return outputDirectory;
}

test("accepts the exact build output", async (context) => {
  await validateDeploymentAssets({ assetsDirectory: await deploymentFixture(context) });
});

test("rejects stale headers and untracked deployment files", async (context) => {
  const outputDirectory = await deploymentFixture(context);
  const headersPath = join(outputDirectory, "_headers");
  await writeFile(headersPath, (await readFile(headersPath, "utf8")).replace("max-age=0", "max-age=300"));
  await assert.rejects(validateDeploymentAssets({ assetsDirectory: outputDirectory }), /differs/);
  await writeFile(join(outputDirectory, "private.txt"), "must not deploy\n");
  await assert.rejects(validateDeploymentAssets({ assetsDirectory: outputDirectory }), /must contain exactly/);
});
