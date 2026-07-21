import { lstat, readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { validateReleaseAppcast } from "./release-feed.mjs";

const projectDirectory = dirname(fileURLToPath(import.meta.url));

function fail(message) {
  throw new Error(`update feed deployment validation failed: ${message}`);
}

async function exactEntries(path, expected) {
  const actual = (await readdir(path).catch(() => fail(`directory does not exist: ${path}`))).sort();
  const sortedExpected = [...expected].sort();
  if (actual.length !== sortedExpected.length || actual.some((item, index) => item !== sortedExpected[index])) {
    fail(`${path} must contain exactly: ${sortedExpected.join(", ")}`);
  }
}

async function regularFile(path) {
  const stats = await lstat(path).catch(() => fail(`file does not exist: ${path}`));
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size === 0) fail(`unsafe deployment file: ${path}`);
}

export async function validateDeploymentAssets({ assetsDirectory = join(projectDirectory, "dist") } = {}) {
  const midorieDirectory = join(assetsDirectory, "midorie");
  const headersPath = join(assetsDirectory, "_headers");
  const appcastPath = join(midorieDirectory, "appcast.xml");
  await exactEntries(assetsDirectory, ["_headers", "midorie"]);
  await exactEntries(midorieDirectory, ["appcast.xml"]);
  await Promise.all([regularFile(headersPath), regularFile(appcastPath)]);
  const [headers, expectedHeaders, appcast] = await Promise.all([
    readFile(headersPath, "utf8"),
    readFile(join(projectDirectory, "assets", "_headers"), "utf8"),
    readFile(appcastPath, "utf8"),
  ]);
  if (headers !== expectedHeaders) fail("deployment _headers differs from the version-controlled policy");
  validateReleaseAppcast(appcast);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await validateDeploymentAssets();
  console.log("update feed deployment assets verified");
}
