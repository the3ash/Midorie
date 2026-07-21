import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  validateReleaseAppcast,
  validateReleaseMetadata,
  validateRepository,
  validateTag,
} from "./release-feed.mjs";

const projectDirectory = dirname(fileURLToPath(import.meta.url));
const headersPath = join(projectDirectory, "assets", "_headers");
const defaultOutputDirectory = join(projectDirectory, "dist");

function fail(message) {
  throw new Error(`update feed preparation failed: ${message}`);
}

async function requireRegularFile(path, label) {
  const stats = await lstat(path).catch(() => fail(`${label} does not exist`));
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size === 0) {
    fail(`${label} must be a non-empty regular file`);
  }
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
  return (await fetchResponse(url, {
    accept: "application/vnd.github+json",
    token,
    fetchImpl,
  })).json();
}

async function downloadAsset(asset, token, fetchImpl, { retainBytes = false } = {}) {
  const response = await fetchResponse(asset.url, {
    accept: "application/octet-stream",
    token,
    fetchImpl,
  });
  if (!response.body) fail(`asset response has no body: ${asset.name}`);
  const chunks = [];
  let downloadedSize = 0;
  for await (const chunk of response.body) {
    downloadedSize += chunk.byteLength;
    if (retainBytes) chunks.push(Buffer.from(chunk));
  }
  if (downloadedSize !== asset.size) {
    fail(`downloaded size differs from GitHub metadata: ${asset.name}`);
  }
  return retainBytes ? Buffer.concat(chunks, downloadedSize) : undefined;
}

export async function prepareAssets({
  repository,
  tag,
  outputDirectory = defaultOutputDirectory,
  token,
  fetchImpl = fetch,
}) {
  validateRepository(repository);
  validateTag(tag);
  if (!token) fail("GITHUB_TOKEN is required");
  const resolvedOutput = resolve(outputDirectory);
  const outputExists = await lstat(resolvedOutput).then(() => true, (error) => {
    if (error?.code === "ENOENT") return false;
    throw error;
  });
  if (outputExists) fail("output directory already exists");
  await requireRegularFile(headersPath, "headers policy");

  const apiRoot = `https://api.github.com/repos/${repository}`;
  const [release, latestRelease, headers] = await Promise.all([
    fetchJson(`${apiRoot}/releases/tags/${tag}`, token, fetchImpl),
    fetchJson(`${apiRoot}/releases/latest`, token, fetchImpl),
    readFile(headersPath),
  ]);
  const assets = validateReleaseMetadata({ release, latestRelease, repository, tag });
  const assetsByName = Object.fromEntries(assets.map((asset) => [asset.name, asset]));
  const dmgName = `Midorie-${tag.slice(1)}.dmg`;
  const appcastBytes = await downloadAsset(assetsByName["appcast.xml"], token, fetchImpl, {
    retainBytes: true,
  });
  let appcast;
  try {
    appcast = new TextDecoder("utf-8", { fatal: true }).decode(appcastBytes);
  } catch {
    fail("appcast.xml must use valid UTF-8");
  }
  validateReleaseAppcast(appcast, {
    repository,
    tag,
    dmgSize: assetsByName[dmgName].size,
  });
  await downloadAsset(assetsByName[dmgName], token, fetchImpl);

  const parent = dirname(resolvedOutput);
  const staging = join(parent, `.update-feed.${randomUUID()}`);
  await mkdir(parent, { recursive: true });
  try {
    await mkdir(join(staging, "midorie"), { recursive: true });
    await writeFile(join(staging, "_headers"), headers, { flag: "wx", mode: 0o644 });
    await writeFile(join(staging, "midorie", "appcast.xml"), appcastBytes, { flag: "wx", mode: 0o644 });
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
  values["output-dir"] ||= defaultOutputDirectory;
  if (!values.repository || !values.tag) fail("missing required argument");
  return values;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArguments(process.argv.slice(2));
  const output = await prepareAssets({
    repository: args.repository,
    tag: args.tag,
    outputDirectory: args["output-dir"],
    token: process.env.GITHUB_TOKEN,
  });
  console.log(`update feed assets prepared at: ${output}`);
}
