import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fetchRelease } from "../fetch-release.mjs";
import { createReleaseFixture, releaseMetadata, repository, tag } from "../test-support/helpers.mjs";

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), "midorie-fetch-release-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  const source = await createReleaseFixture(root);
  const names = await readdir(source);
  const entries = await Promise.all(names.map(async (name) => [name, await readFile(join(source, name))]));
  const contents = new Map(entries);
  const sizeByName = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await stat(join(source, name))).size])));
  const release = releaseMetadata({ sizeByName });
  return { root, source, contents, release };
}

function githubFetch({ release, contents, latest = release }) {
  return async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer fixture-token");
    if (url.endsWith(`/releases/tags/${tag}`)) return Response.json(release);
    if (url.endsWith("/releases/latest")) return Response.json(latest);
    const asset = release.assets.find((item) => item.url === url);
    if (asset) {
      assert.equal(options.headers.Accept, "application/octet-stream");
      return new Response(contents.get(asset.name));
    }
    return new Response("not found", { status: 404 });
  };
}

test("downloads exactly two canonical assets into a new directory", async (context) => {
  const { root, contents, release } = await fixture(context);
  const outputDirectory = join(root, "downloaded");
  await fetchRelease({
    repository,
    tag,
    outputDirectory,
    token: "fixture-token",
    fetchImpl: githubFetch({ release, contents }),
  });
  assert.deepEqual((await readdir(outputDirectory)).sort(), release.assets.map((asset) => asset.name).sort());
  assert.deepEqual(await readFile(join(outputDirectory, "appcast.xml")), contents.get("appcast.xml"));
});

test("fails before downloading when the requested tag is not latest", async (context) => {
  const { root, contents, release } = await fixture(context);
  const outputDirectory = join(root, "downloaded");
  await assert.rejects(
    fetchRelease({
      repository,
      tag,
      outputDirectory,
      token: "fixture-token",
      fetchImpl: githubFetch({ release, contents, latest: { ...release, tag_name: "v1.2.4" } }),
    }),
    /latest stable GitHub Release/,
  );
  await assert.rejects(stat(outputDirectory), /ENOENT/);
});

test("removes staging output when an asset download is incomplete", async (context) => {
  const { root, contents, release } = await fixture(context);
  const outputDirectory = join(root, "downloaded");
  const brokenContents = new Map(contents);
  brokenContents.set("Midorie-1.2.3.dmg", Buffer.from("short"));
  await assert.rejects(
    fetchRelease({
      repository,
      tag,
      outputDirectory,
      token: "fixture-token",
      fetchImpl: githubFetch({ release, contents: brokenContents }),
    }),
    /downloaded size differs/,
  );
  await assert.rejects(stat(outputDirectory), /ENOENT/);
});

test("leaves appcast semantics to the preparation boundary", async (context) => {
  const { root, contents, release } = await fixture(context);
  const outputDirectory = join(root, "downloaded");
  const malformedContents = new Map(contents);
  malformedContents.set("appcast.xml", Buffer.from("not XML"));
  release.assets.find((asset) => asset.name === "appcast.xml").size = malformedContents.get("appcast.xml").length;

  await fetchRelease({
    repository,
    tag,
    outputDirectory,
    token: "fixture-token",
    fetchImpl: githubFetch({ release, contents: malformedContents }),
  });
  assert.equal(await readFile(join(outputDirectory, "appcast.xml"), "utf8"), "not XML");
});
