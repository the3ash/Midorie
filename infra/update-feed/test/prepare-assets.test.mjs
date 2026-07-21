import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { prepareAssets } from "../prepare-assets.mjs";
import { createReleaseFixture, repository, tag } from "../test-support/helpers.mjs";

test("publishes only the verified appcast and response policy", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "midorie-feed-assets-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const releaseDirectory = await createReleaseFixture(root);
  const outputDirectory = join(root, "dist");
  await prepareAssets({ releaseDirectory, repository, tag, outputDirectory });
  assert.deepEqual((await readdir(outputDirectory)).sort(), ["_headers", "midorie"]);
  assert.deepEqual(await readdir(join(outputDirectory, "midorie")), ["appcast.xml"]);
  assert.equal(
    await readFile(join(outputDirectory, "midorie", "appcast.xml"), "utf8"),
    await readFile(join(releaseDirectory, "appcast.xml"), "utf8"),
  );
  const headers = await readFile(join(outputDirectory, "_headers"), "utf8");
  assert.match(headers, /Cache-Control: public, max-age=0, must-revalidate/);
  assert.match(headers, /Access-Control-Allow-Origin: \*/);
});

test("rejects an existing output without modifying it", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "midorie-feed-assets-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const releaseDirectory = await createReleaseFixture(root);
  const outputDirectory = join(root, "dist");
  await writeFile(outputDirectory, "sentinel\n");
  await assert.rejects(prepareAssets({ releaseDirectory, repository, tag, outputDirectory }), /already exists/);
  assert.equal(await readFile(outputDirectory, "utf8"), "sentinel\n");
});

test("is the single semantic validation boundary for downloaded appcast", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "midorie-feed-assets-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const releaseDirectory = await createReleaseFixture(root);
  await writeFile(join(releaseDirectory, "appcast.xml"), "not XML");

  await assert.rejects(
    prepareAssets({ releaseDirectory, repository, tag, outputDirectory: join(root, "dist") }),
    /well-formed XML/,
  );
});
