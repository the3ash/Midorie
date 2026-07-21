import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { SaxesParser } from "saxes";

const tagPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const repositoryPattern = /^[A-Za-z0-9][A-Za-z0-9.-]*\/[A-Za-z0-9_.-]+$/;
const sparkleNamespace = "http://www.andymatuschak.org/xml-namespaces/sparkle";
const xmlNamespace = "http://www.w3.org/XML/1998/namespace";

function fail(message) {
  throw new Error(`release feed validation failed: ${message}`);
}

function escapeRegularExpression(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function validateTag(tag) {
  if (!tagPattern.test(tag)) fail("tag must use vX.Y.Z without leading zeroes");
  return tag;
}

export function validateRepository(repository) {
  if (!repositoryPattern.test(repository) || repository.includes("..")) {
    fail("repository must use owner/name");
  }
  return repository;
}

function attribute(element, localName) {
  return Object.values(element.attributes).find((value) => value.local === localName);
}

export function inspectAppcast(appcast) {
  const stack = [];
  const descriptions = [];
  let activeText = null;
  let root = "";
  let channelCount = 0;
  let itemCount = 0;
  let enclosureCount = 0;
  let containsDoctype = false;
  let releaseNotesLinkCount = 0;
  let shortVersion = "";
  let buildNumber = "";
  let shortVersionNamespace = "";
  let buildNumberNamespace = "";
  let shortVersionCount = 0;
  let buildNumberCount = 0;
  let enclosure = null;
  const parser = new SaxesParser({ xmlns: true });

  parser.on("opentag", (element) => {
    const local = element.local;
    const parent = stack.at(-1);
    if (stack.length === 0) root = local;
    if (stack.length === 1 && parent === "rss" && local === "channel") channelCount += 1;
    if (stack.length === 2 && parent === "channel" && local === "item") itemCount += 1;

    if (stack.length === 3 && parent === "item") {
      if (local === "enclosure") {
        enclosureCount += 1;
        enclosure = {
          url: attribute(element, "url")?.value ?? "",
          length: attribute(element, "length")?.value ?? "",
          type: attribute(element, "type")?.value ?? "",
          signature: attribute(element, "edSignature")?.value ?? "",
          signatureNamespace: attribute(element, "edSignature")?.uri ?? "",
        };
      } else if (local === "shortVersionString") {
        shortVersionCount += 1;
        activeText = { kind: "shortVersion", namespace: element.uri, value: "" };
      } else if (local === "version") {
        buildNumberCount += 1;
        activeText = { kind: "buildNumber", namespace: element.uri, value: "" };
      } else if (local === "releaseNotesLink") {
        releaseNotesLinkCount += 1;
      } else if (local === "description") {
        activeText = {
          kind: "description",
          format: attribute(element, "format")?.value ?? "",
          formatNamespace: attribute(element, "format")?.uri ?? "",
          language: attribute(element, "lang")?.value ?? "",
          languageNamespace: attribute(element, "lang")?.uri ?? "",
          value: "",
        };
        descriptions.push(activeText);
      }
    }
    stack.push(local);
  });
  parser.on("text", (value) => { if (activeText) activeText.value += value; });
  parser.on("cdata", (value) => { if (activeText) activeText.value += value; });
  parser.on("closetag", () => {
    const closing = stack.pop();
    if (activeText && ["shortVersionString", "version", "description"].includes(closing)) {
      if (activeText.kind === "shortVersion") {
        shortVersion = activeText.value.trim();
        shortVersionNamespace = activeText.namespace;
      }
      if (activeText.kind === "buildNumber") {
        buildNumber = activeText.value.trim();
        buildNumberNamespace = activeText.namespace;
      }
      activeText = null;
    }
  });
  parser.on("doctype", () => { containsDoctype = true; });

  try {
    parser.write(appcast).close();
  } catch (error) {
    fail(`appcast must be well-formed XML: ${error.message}`);
  }
  if (containsDoctype) fail("appcast must not contain a DOCTYPE");
  if (root !== "rss") fail("appcast root element must be rss");
  if (channelCount !== 1) fail("appcast must contain exactly one channel");

  return {
    itemCount,
    enclosureCount,
    enclosure,
    shortVersion,
    buildNumber,
    shortVersionNamespace,
    buildNumberNamespace,
    shortVersionCount,
    buildNumberCount,
    descriptions,
    releaseNotesLinkCount,
  };
}

export function validateReleaseAppcast(appcast, { repository, tag, zipSize } = {}) {
  const result = inspectAppcast(appcast);
  if (result.itemCount !== 1) fail("release appcast must contain exactly one item");
  if (result.enclosureCount !== 1 || !result.enclosure) {
    fail("release appcast must contain exactly one enclosure");
  }
  if (result.shortVersionCount !== 1 || result.buildNumberCount !== 1 ||
      result.shortVersionNamespace !== sparkleNamespace || result.buildNumberNamespace !== sparkleNamespace) {
    fail("release appcast must contain exactly one Sparkle version and short version");
  }
  if (!/^\d+$/.test(result.buildNumber) || BigInt(result.buildNumber) < 1n) {
    fail("release appcast must contain a positive Sparkle build number");
  }
  if (!tagPattern.test(`v${result.shortVersion}`)) {
    fail("release appcast contains an invalid marketing version");
  }
  if (!result.enclosure.signature || result.enclosure.signatureNamespace !== sparkleNamespace) {
    fail("release appcast is missing the namespaced EdDSA signature");
  }
  if (result.enclosure.type !== "application/octet-stream") {
    fail("release appcast enclosure has an unexpected content type");
  }
  const genericURL = result.enclosure.url.match(
    /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/v(\d+\.\d+\.\d+)\/Midorie-(\d+\.\d+\.\d+)\.zip$/,
  );
  if (!genericURL || genericURL[1] !== result.shortVersion || genericURL[2] !== result.shortVersion) {
    fail("release appcast ZIP URL is not canonical");
  }
  if (result.releaseNotesLinkCount !== 0) fail("release appcast must embed release notes");

  const defaultDescriptions = result.descriptions.filter((item) => !item.language);
  const chineseDescriptions = result.descriptions.filter((item) => item.language === "zh-Hans");
  if (result.descriptions.length !== 2 ||
      defaultDescriptions.length !== 1 || defaultDescriptions[0].format !== "markdown" ||
      defaultDescriptions[0].formatNamespace !== sparkleNamespace ||
      !defaultDescriptions[0].value.trim()) {
    fail("release appcast must contain one non-empty default Markdown description");
  }
  if (chineseDescriptions.length !== 1 || chineseDescriptions[0].format !== "markdown" ||
      chineseDescriptions[0].formatNamespace !== sparkleNamespace ||
      chineseDescriptions[0].languageNamespace !== xmlNamespace ||
      !chineseDescriptions[0].value.trim()) {
    fail("release appcast must contain one non-empty zh-Hans Markdown description");
  }

  if (tag !== undefined) {
    validateTag(tag);
    if (result.shortVersion !== tag.slice(1)) fail("appcast version does not match the Release tag");
  }
  if (repository !== undefined) {
    validateRepository(repository);
    const effectiveTag = tag ?? `v${result.shortVersion}`;
    const expectedURL = `https://github.com/${repository}/releases/download/${effectiveTag}/Midorie-${result.shortVersion}.zip`;
    if (result.enclosure.url !== expectedURL) fail("appcast ZIP URL is not canonical");
  }
  if (zipSize !== undefined && result.enclosure.length !== String(zipSize)) {
    fail("appcast ZIP length does not match the Release asset");
  }
  return result;
}

async function requireRegularFile(path, label) {
  const stats = await lstat(path).catch(() => fail(`${label} does not exist`));
  if (!stats.isFile() || stats.isSymbolicLink() || stats.size === 0) {
    fail(`${label} must be a non-empty regular file`);
  }
  return stats;
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function validateReleaseMetadata({ release, latestRelease, repository, tag }) {
  validateRepository(repository);
  validateTag(tag);
  if (latestRelease?.tag_name !== tag || latestRelease?.draft !== false || latestRelease?.prerelease !== false) {
    fail("requested tag is not the latest stable GitHub Release");
  }
  const version = tag.slice(1);
  const expectedNames = [
    `Midorie-${version}.dmg`,
    `Midorie-${version}.zip`,
    `Midorie-${version}.sha256`,
    "appcast.xml",
  ].sort();
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const actualNames = assets.map((asset) => asset.name).sort();
  if (release?.tag_name !== tag || release?.draft !== false || release?.prerelease !== false ||
      actualNames.length !== expectedNames.length ||
      actualNames.some((name, index) => name !== expectedNames[index]) ||
      new Set(actualNames).size !== expectedNames.length ||
      assets.some((asset) => asset.state !== "uploaded" || !Number.isSafeInteger(asset.size) || asset.size < 1)) {
    fail("GitHub Release must be stable and contain exactly the four expected assets");
  }
  for (const asset of assets) {
    const expectedURL = `https://github.com/${repository}/releases/download/${tag}/${asset.name}`;
    const expectedAPIURL = new RegExp(`^https://api\\.github\\.com/repos/${escapeRegularExpression(repository)}/releases/assets/[1-9][0-9]*$`);
    if (asset.browser_download_url !== expectedURL || !expectedAPIURL.test(asset.url)) {
      fail(`GitHub Release asset metadata is not canonical: ${asset.name}`);
    }
  }
  return assets;
}

export async function validateReleaseDirectory({ directory, repository, tag }) {
  validateRepository(repository);
  validateTag(tag);
  const version = tag.slice(1);
  const names = [
    `Midorie-${version}.dmg`,
    `Midorie-${version}.zip`,
    `Midorie-${version}.sha256`,
    "appcast.xml",
  ];
  const actualNames = (await readdir(directory).catch(() => fail("release directory does not exist"))).sort();
  if (actualNames.length !== names.length ||
      actualNames.some((name, index) => name !== [...names].sort()[index])) {
    fail("release directory must contain exactly the four expected assets");
  }
  const paths = Object.fromEntries(names.map((name) => [name, join(directory, name)]));
  const stats = await Promise.all(names.map((name) => requireRegularFile(paths[name], name)));
  const contents = await Promise.all(names.map((name) => readFile(paths[name])));
  const files = Object.fromEntries(names.map((name, index) => [name, contents[index]]));
  const checksumName = `Midorie-${version}.sha256`;
  const checksumLines = files[checksumName].toString("utf8").trimEnd().split("\n");
  const expectedChecksumNames = [`Midorie-${version}.dmg`, `Midorie-${version}.zip`];
  if (checksumLines.length !== 2) fail("checksum asset must contain exactly two records");
  const recorded = new Map();
  for (const line of checksumLines) {
    const match = line.match(/^([0-9a-f]{64})  (Midorie-[^/]+\.(?:dmg|zip))$/);
    if (!match || recorded.has(match[2])) fail("checksum asset contains an invalid record");
    recorded.set(match[2], match[1]);
  }
  for (const name of expectedChecksumNames) {
    if (recorded.get(name) !== sha256(files[name])) fail(`SHA-256 mismatch for ${name}`);
  }
  const zipName = `Midorie-${version}.zip`;
  const appcast = files["appcast.xml"].toString("utf8");
  const appcastInfo = validateReleaseAppcast(appcast, {
    repository,
    tag,
    zipSize: stats[names.indexOf(zipName)].size,
  });
  return { appcast, appcastInfo };
}

export function compareVersions(left, right) {
  const leftParts = left.split(".").map(BigInt);
  const rightParts = right.split(".").map(BigInt);
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] > rightParts[index]) return 1;
    if (leftParts[index] < rightParts[index]) return -1;
  }
  return 0;
}
