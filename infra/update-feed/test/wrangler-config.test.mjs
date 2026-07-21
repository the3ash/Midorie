import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const configuration = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));

test("keeps the Dashboard-managed custom domain outside source control", () => {
  assert.equal(configuration.name, "midorie-update-feed");
  assert.equal(configuration.workers_dev, false);
  assert.equal(configuration.preview_urls, false);
  assert.equal(configuration.assets.directory, "./dist");
  assert.equal(Object.hasOwn(configuration, "route"), false);
  assert.equal(Object.hasOwn(configuration, "routes"), false);
});

test("deploys static assets without a dynamic Worker entry point", () => {
  assert.equal(Object.hasOwn(configuration, "main"), false);
  assert.equal(configuration.assets.html_handling, "none");
  assert.equal(configuration.assets.not_found_handling, "none");
});
