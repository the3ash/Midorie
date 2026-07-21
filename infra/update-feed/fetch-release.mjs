import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import {
  validateReleaseDirectory,
  validateReleaseMetadata,
  validateRepository,
  validateTag,
} from "./release-feed.mjs";

function fail(message) {
  throw new Error(`GitHub Release download failed: ${message}`);
}

async function fetchResponse(url, { accept, token, fetchImpl }) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: accept,
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Midorie-Update-Feed",
    },
  });
  if (!response.ok) fail(`${url} returned HTTP ${response.status}`);
  return response;
}

async function fetchJson(url, token, fetchImpl) {
  return (await fetchResponse(url, { accept: "application/vnd.github+json", token, fetchImpl })).json();
}

export async function fetchRelease({ repository, tag, outputDirectory, token, fetchImpl = fetch }) {
  validateRepository(repository);
  validateTag(tag);
  if (!token) fail("GITHUB_TOKEN is required");
  const resolvedOutput = resolve(outputDirectory);
  if (await lstat(resolvedOutput).then(() => true, (error) => {
    if (error?.code === "ENOENT") return false;
    throw error;
  })) fail("output directory already exists");

  const apiRoot = `https://api.github.com/repos/${repository}`;
  const [release, latestRelease] = await Promise.all([
    fetchJson(`${apiRoot}/releases/tags/${tag}`, token, fetchImpl),
    fetchJson(`${apiRoot}/releases/latest`, token, fetchImpl),
  ]);
  const assets = validateReleaseMetadata({ release, latestRelease, repository, tag });
  const staging = join(dirname(resolvedOutput), `.release-assets.${randomUUID()}`);
  await mkdir(dirname(resolvedOutput), { recursive: true });
  await mkdir(staging);
  try {
    for (const asset of assets) {
      const response = await fetchResponse(asset.url, { accept: "application/octet-stream", token, fetchImpl });
      if (!response.body) fail(`asset response has no body: ${asset.name}`);
      const destination = join(staging, asset.name);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(destination, { flags: "wx", mode: 0o644 }));
      const stats = await lstat(destination);
      if (stats.size !== asset.size) fail(`downloaded size differs from GitHub metadata: ${asset.name}`);
    }
    await validateReleaseDirectory({ directory: staging, repository, tag });
    await rename(staging, resolvedOutput);
  } catch (error) {
    await rm(staging, { force: true, recursive: true });
    throw error;
  }
  return resolvedOutput;
}

function parseArguments(args) {
  const values = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (["--repository", "--tag", "--output-dir"].includes(argument)) {
      values[argument.slice(2)] = args[++index] ?? "";
    } else {
      fail(`unknown argument: ${argument}`);
    }
  }
  if (!values.repository || !values.tag || !values["output-dir"]) fail("missing required argument");
  return values;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArguments(process.argv.slice(2));
  const output = await fetchRelease({
    repository: args.repository,
    tag: args.tag,
    outputDirectory: args["output-dir"],
    token: process.env.GITHUB_TOKEN,
  });
  console.log(`verified GitHub Release downloaded to: ${output}`);
}
