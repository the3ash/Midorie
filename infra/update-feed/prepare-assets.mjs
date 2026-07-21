import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { validateReleaseDirectory } from "./release-feed.mjs";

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

export async function prepareAssets({
  releaseDirectory,
  repository,
  tag,
  outputDirectory = defaultOutputDirectory,
}) {
  const resolvedOutput = resolve(outputDirectory);
  const outputExists = await lstat(resolvedOutput).then(() => true, (error) => {
    if (error?.code === "ENOENT") return false;
    throw error;
  });
  if (outputExists) fail("output directory already exists");
  await requireRegularFile(headersPath, "headers policy");
  const [{ appcast }, headers] = await Promise.all([
    validateReleaseDirectory({ directory: resolve(releaseDirectory), repository, tag }),
    readFile(headersPath, "utf8"),
  ]);

  const parent = dirname(resolvedOutput);
  const staging = join(parent, `.update-feed.${randomUUID()}`);
  await mkdir(parent, { recursive: true });
  await mkdir(join(staging, "midorie"), { recursive: true });
  try {
    await writeFile(join(staging, "_headers"), headers, { flag: "wx", mode: 0o644 });
    await writeFile(join(staging, "midorie", "appcast.xml"), appcast, { flag: "wx", mode: 0o644 });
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
    if (["--release-dir", "--repository", "--tag", "--output-dir"].includes(argument)) {
      values[argument.slice(2)] = args[++index] ?? "";
    } else {
      fail(`unknown argument: ${argument}`);
    }
  }
  values["output-dir"] ||= defaultOutputDirectory;
  if (!values["release-dir"] || !values.repository || !values.tag) fail("missing required argument");
  return values;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArguments(process.argv.slice(2));
  const output = await prepareAssets({
    releaseDirectory: args["release-dir"],
    repository: args.repository,
    tag: args.tag,
    outputDirectory: args["output-dir"],
  });
  console.log(`update feed assets prepared at: ${output}`);
}
