import assert from "node:assert/strict";
import test from "node:test";

import {
  inspectAppcast,
  validateReleaseAppcast,
  validateReleaseMetadata,
} from "../release-feed.mjs";
import { appcast, releaseMetadata, repository, tag } from "../test-support/helpers.mjs";

test("accepts the exact immutable Release asset set and appcast relationship", () => {
  const release = releaseMetadata({
    sizeByName: { "Midorie-1.2.3.dmg": 20, "appcast.xml": 100 },
  });
  assert.equal(validateReleaseMetadata({ release, latestRelease: release, repository, tag }).length, 2);
  const result = validateReleaseAppcast(appcast({ dmgSize: 20 }), {
    repository,
    tag,
    dmgSize: 20,
  });
  assert.equal(result.shortVersion, "1.2.3");
  assert.equal(result.buildNumber, "123");
});

test("rejects every extra Release asset", () => {
  const release = releaseMetadata();
  release.assets.push({
    name: "private.txt",
    size: 1,
    state: "uploaded",
    url: `https://api.github.com/repos/${repository}/releases/assets/3`,
    browser_download_url: `https://github.com/${repository}/releases/download/${tag}/private.txt`,
  });
  assert.throws(
    () => validateReleaseMetadata({ release, latestRelease: release, repository, tag }),
    /exactly the two expected assets/,
  );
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
  assert.equal(validateReleaseMetadata({ release, latestRelease: release, repository, tag }).length, 2);
  assert.throws(
    () => validateReleaseMetadata({ release, latestRelease: { ...release, tag_name: "v1.2.4" }, repository, tag }),
    /latest stable GitHub Release/,
  );
  assert.throws(
    () => validateReleaseMetadata({ release: { ...release, assets: release.assets.slice(1) }, latestRelease: release, repository, tag }),
    /exactly the two expected assets/,
  );
});
