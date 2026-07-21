import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  inspectAppcast,
  validateReleaseAppcast,
  validateReleaseDirectory,
  validateReleaseMetadata,
} from "../release-feed.mjs";
import { appcast, createReleaseFixture, releaseMetadata, repository, tag } from "../test-support/helpers.mjs";

test("accepts the exact immutable Release asset set and appcast relationship", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "midorie-release-feed-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const directory = await createReleaseFixture(root);
  const result = await validateReleaseDirectory({ directory, repository, tag });
  assert.equal(result.appcastInfo.shortVersion, "1.2.3");
  assert.equal(result.appcastInfo.buildNumber, "123");
});

test("rejects a checksum that does not bind the downloaded assets", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "midorie-release-feed-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const directory = await createReleaseFixture(root);
  await writeFile(join(directory, "Midorie-1.2.3.dmg"), "changed\n");
  await assert.rejects(validateReleaseDirectory({ directory, repository, tag }), /SHA-256 mismatch/);
});

test("rejects unexpected files before anything can be deployed", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "midorie-release-feed-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const directory = await createReleaseFixture(root);
  await writeFile(join(directory, "private.txt"), "must not deploy\n");
  await assert.rejects(validateReleaseDirectory({ directory, repository, tag }), /exactly the three expected assets/);
});

test("requires one item, embedded bilingual Markdown, and no releaseNotesLink", () => {
  const valid = appcast({ dmgSize: 20 });
  assert.equal(validateReleaseAppcast(valid).itemCount, 1);
  assert.throws(() => validateReleaseAppcast(appcast({ dmgSize: 20, itemCount: 2 })), /exactly one item/);
  assert.throws(() => validateReleaseAppcast(appcast({ dmgSize: 20, releaseNotesLink: true })), /embed release notes/);
});

test("requires the exact Sparkle and XML namespaces and unique version fields", () => {
  const valid = appcast({ dmgSize: 20 });
  assert.throws(
    () => validateReleaseAppcast(valid.replace("sparkle:edSignature", "edSignature")),
    /namespaced EdDSA signature/,
  );
  assert.throws(
    () => validateReleaseAppcast(valid.replace('xml:lang="zh-Hans"', 'lang="zh-Hans"')),
    /zh-Hans Markdown description/,
  );
  assert.throws(
    () => validateReleaseAppcast(valid.replace("<sparkle:version>123</sparkle:version>", "<sparkle:version>123</sparkle:version><sparkle:version>123</sparkle:version>")),
    /exactly one Sparkle version/,
  );
});

test("binds the canonical download URL version to the appcast version", () => {
  const mismatchedURL = appcast({ dmgSize: 20 }).replace(
    "/download/v1.2.3/Midorie-1.2.3.dmg",
    "/download/v1.2.4/Midorie-1.2.4.dmg",
  );
  assert.throws(() => validateReleaseAppcast(mismatchedURL), /DMG URL is not canonical/);
});

test("rejects malformed XML, DOCTYPE, and a missing channel", () => {
  assert.throws(() => inspectAppcast("<rss><channel></rss>"), /well-formed XML/);
  assert.throws(() => inspectAppcast("<!DOCTYPE rss><rss><channel/></rss>"), /DOCTYPE/);
  assert.throws(() => inspectAppcast("<rss/>"), /exactly one channel/);
});

test("requires the selected tag to be the latest stable Release", () => {
  const release = releaseMetadata();
  assert.equal(validateReleaseMetadata({ release, latestRelease: release, repository, tag }).length, 3);
  assert.throws(
    () => validateReleaseMetadata({ release, latestRelease: { ...release, tag_name: "v1.2.4" }, repository, tag }),
    /latest stable GitHub Release/,
  );
  assert.throws(
    () => validateReleaseMetadata({ release: { ...release, assets: release.assets.slice(1) }, latestRelease: release, repository, tag }),
    /exactly the three expected assets/,
  );
});

test("appcast bytes remain readable after validation", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "midorie-release-feed-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const directory = await createReleaseFixture(root);
  const expected = await readFile(join(directory, "appcast.xml"), "utf8");
  assert.equal((await validateReleaseDirectory({ directory, repository, tag })).appcast, expected);
});
