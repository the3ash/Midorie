import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { prepareAssets } from "../prepare-assets.mjs";
import { releaseFixture, repository, tag } from "../test-support/helpers.mjs";

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), "midorie-feed-assets-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  return { root, ...releaseFixture() };
}

function githubFetch({ release, contents, latest = release, downloaded = [] }) {
  return async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer fixture-token");
    if (url.endsWith(`/releases/tags/${tag}`)) return Response.json(release);
    if (url.endsWith("/releases/latest")) return Response.json(latest);
    const asset = release.assets.find((item) => item.url === url);
    if (asset) {
      assert.equal(options.headers.Accept, "application/octet-stream");
      downloaded.push(asset.name);
      return new Response(contents.get(asset.name));
    }
    return new Response("not found", { status: 404 });
  };
}

test("builds the exact deployment from one latest stable Release", async (context) => {
  const { root, contents, release } = await fixture(context);
  const outputDirectory = join(root, "dist");
  const downloaded = [];
  await prepareAssets({
    repository,
    tag,
    outputDirectory,
    token: "fixture-token",
    fetchImpl: githubFetch({ release, contents, downloaded }),
  });

  assert.deepEqual(downloaded, ["appcast.xml", "Midorie-1.2.3.dmg"]);
  assert.deepEqual((await readdir(outputDirectory)).sort(), ["_headers", "midorie"]);
  assert.deepEqual(await readdir(join(outputDirectory, "midorie")), ["appcast.xml"]);
  assert.deepEqual(
    await readFile(join(outputDirectory, "midorie", "appcast.xml")),
    contents.get("appcast.xml"),
  );
  const headers = await readFile(join(outputDirectory, "_headers"), "utf8");
  assert.match(headers, /Cache-Control: public, max-age=0, must-revalidate/);
  assert.match(headers, /Access-Control-Allow-Origin: \*/);
});

test("rejects an existing output before any network request", async (context) => {
  const { root } = await fixture(context);
  const outputDirectory = join(root, "dist");
  await writeFile(outputDirectory, "sentinel\n");
  await assert.rejects(
    prepareAssets({
      repository,
      tag,
      outputDirectory,
      token: "fixture-token",
      fetchImpl: async () => assert.fail("network must not be reached"),
    }),
    /already exists/,
  );
  assert.equal(await readFile(outputDirectory, "utf8"), "sentinel\n");
});

test("fails closed when the requested tag is not latest", async (context) => {
  const { root, contents, release } = await fixture(context);
  const outputDirectory = join(root, "dist");
  await assert.rejects(
    prepareAssets({
      repository,
      tag,
      outputDirectory,
      token: "fixture-token",
      fetchImpl: githubFetch({
        release,
        contents,
        latest: { ...release, tag_name: "v1.2.4" },
      }),
    }),
    /latest stable GitHub Release/,
  );
  await assert.rejects(stat(outputDirectory), /ENOENT/);
});

test("rejects an invalid appcast before downloading the DMG", async (context) => {
  const { root, contents, release } = await fixture(context);
  contents.set("appcast.xml", Buffer.from("not XML"));
  release.assets.find((asset) => asset.name === "appcast.xml").size = contents.get("appcast.xml").length;
  const downloaded = [];
  await assert.rejects(
    prepareAssets({
      repository,
      tag,
      outputDirectory: join(root, "dist"),
      token: "fixture-token",
      fetchImpl: githubFetch({ release, contents, downloaded }),
    }),
    /well-formed XML/,
  );
  assert.deepEqual(downloaded, ["appcast.xml"]);
});

test("rejects a DMG whose downloaded bytes differ from GitHub metadata", async (context) => {
  const { root, contents, release } = await fixture(context);
  contents.set("Midorie-1.2.3.dmg", Buffer.from("short"));
  const outputDirectory = join(root, "dist");
  await assert.rejects(
    prepareAssets({
      repository,
      tag,
      outputDirectory,
      token: "fixture-token",
      fetchImpl: githubFetch({ release, contents }),
    }),
    /downloaded size differs/,
  );
  await assert.rejects(stat(outputDirectory), /ENOENT/);
});
