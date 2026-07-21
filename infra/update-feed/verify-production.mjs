import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { compareVersions, validateReleaseAppcast, validateTag } from "./release-feed.mjs";

const PRODUCTION_VERIFY_ATTEMPTS = 40;
const PRODUCTION_VERIFY_INTERVAL_MS = 5000;

function fail(message) {
  throw new Error(`production feed verification failed: ${message}`);
}

function appcastBytes(value) {
  return Buffer.isBuffer(value) ? value : Buffer.from(value);
}

function decodeAppcast(value) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(appcastBytes(value));
  } catch {
    fail("appcast must use valid UTF-8");
  }
}

function validateCandidate(appcast, tag) {
  const candidate = validateReleaseAppcast(decodeAppcast(appcast));
  if (tag !== undefined && `v${candidate.shortVersion}` !== tag) {
    fail("candidate appcast does not match --tag");
  }
  return candidate;
}

async function requestFeed(feedUrl, fetchImpl) {
  const url = new URL(feedUrl);
  url.searchParams.set("midorie_verify", `${Date.now()}-${randomUUID()}`);
  const response = await fetchImpl(url, {
    headers: { "Cache-Control": "no-cache", "User-Agent": "Midorie-Update-Feed" },
  });
  if (response.status !== 200) fail(`production feed returned HTTP ${response.status}`);
  return { response, body: Buffer.from(await response.arrayBuffer()) };
}

export async function guardProduction({ candidateAppcast, tag, feedUrl, fetchImpl = fetch }) {
  const candidateBytes = appcastBytes(candidateAppcast);
  const candidate = validateCandidate(candidateAppcast, tag);
  const { body } = await requestFeed(feedUrl, fetchImpl);
  const production = validateReleaseAppcast(decodeAppcast(body));
  const versionComparison = compareVersions(candidate.shortVersion, production.shortVersion);
  const buildComparison = BigInt(candidate.buildNumber) - BigInt(production.buildNumber);
  const exactVersion = versionComparison === 0 && buildComparison === 0n;
  const strictUpgrade = versionComparison > 0 && buildComparison > 0n;
  if (exactVersion && !body.equals(candidateBytes)) {
    fail("the same Release version and build must be byte-identical");
  }
  if (!exactVersion && !strictUpgrade) {
    fail("candidate must be the same immutable Release or strictly newer in version and build");
  }
  return exactVersion ? "same-release" : "upgrade";
}

function validateHeaders(headers) {
  if (!/^application\/rss\+xml;\s*charset=utf-8$/i.test(headers.get("content-type") ?? "")) {
    fail("production feed has an unexpected Content-Type");
  }
  if (!/^public,\s*max-age=0,\s*must-revalidate$/i.test(headers.get("cache-control") ?? "")) {
    fail("production feed has an unexpected Cache-Control policy");
  }
  if ((headers.get("x-content-type-options") ?? "").toLowerCase() !== "nosniff") {
    fail("production feed is missing X-Content-Type-Options: nosniff");
  }
}

export async function verifyProduction({ candidateAppcast, tag, feedUrl, attempts = PRODUCTION_VERIFY_ATTEMPTS, fetchImpl = fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const candidateBytes = appcastBytes(candidateAppcast);
  validateCandidate(candidateAppcast, tag);
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const { response, body } = await requestFeed(feedUrl, fetchImpl);
      validateHeaders(response.headers);
      if (!body.equals(candidateBytes)) fail("production appcast differs from the verified Release asset");
      return;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await wait(PRODUCTION_VERIFY_INTERVAL_MS);
    }
  }
  throw lastError;
}

function parseArguments(args) {
  const values = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (["--mode", "--tag", "--candidate", "--feed-url"].includes(argument)) {
      values[argument.slice(2)] = args[++index] ?? "";
    } else {
      fail(`unknown argument: ${argument}`);
    }
  }
  if (!["guard", "verify"].includes(values.mode) || !values.tag || !values.candidate || !values["feed-url"]) {
    fail("missing or invalid required argument");
  }
  validateTag(values.tag);
  return values;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArguments(process.argv.slice(2));
  const candidateAppcast = await readFile(args.candidate);
  if (args.mode === "guard") {
    const result = await guardProduction({ candidateAppcast, tag: args.tag, feedUrl: args["feed-url"] });
    console.log(`production monotonicity guard passed: ${result}`);
  } else {
    await verifyProduction({ candidateAppcast, tag: args.tag, feedUrl: args["feed-url"] });
    console.log(`production update feed verified: ${args["feed-url"]}`);
  }
}
