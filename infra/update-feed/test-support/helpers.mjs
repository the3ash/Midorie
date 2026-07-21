import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const repository = "the3ash/Midorie";
export const tag = "v1.2.3";

export function appcast({
  version = "1.2.3",
  build = "123",
  zipSize,
  itemCount = 1,
  releaseNotesLink = false,
} = {}) {
  const item = `
    <item>
      <title>Version ${version}</title>
      <sparkle:version>${build}</sparkle:version>
      <sparkle:shortVersionString>${version}</sparkle:shortVersionString>
      <description sparkle:format="markdown"><![CDATA[# Midorie ${version}\n\n- English]]></description>
      <description xml:lang="zh-Hans" sparkle:format="markdown"><![CDATA[# Midorie ${version}\n\n- 中文]]></description>
      ${releaseNotesLink ? "<sparkle:releaseNotesLink>https://example.com/notes</sparkle:releaseNotesLink>" : ""}
      <enclosure url="https://github.com/${repository}/releases/download/v${version}/Midorie-${version}.zip"
        length="${zipSize}" type="application/octet-stream" sparkle:edSignature="fixture-signature" />
    </item>`;
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Midorie Updates</title>${Array.from({ length: itemCount }, () => item).join("")}
  </channel>
</rss>
`;
}

export async function createReleaseFixture(root, { version = "1.2.3", build = "123" } = {}) {
  const directory = join(root, "release");
  await mkdir(directory, { recursive: true });
  const dmgName = `Midorie-${version}.dmg`;
  const zipName = `Midorie-${version}.zip`;
  const checksumName = `Midorie-${version}.sha256`;
  const dmg = Buffer.from("fixture-dmg-content\n");
  const zip = Buffer.from("fixture-zip-content\n");
  const digest = (data) => createHash("sha256").update(data).digest("hex");
  await Promise.all([
    writeFile(join(directory, dmgName), dmg),
    writeFile(join(directory, zipName), zip),
    writeFile(join(directory, checksumName), `${digest(dmg)}  ${dmgName}\n${digest(zip)}  ${zipName}\n`),
    writeFile(join(directory, "appcast.xml"), appcast({ version, build, zipSize: zip.length })),
  ]);
  return directory;
}

export function releaseMetadata({ version = "1.2.3", sizeByName = {} } = {}) {
  const currentTag = `v${version}`;
  const names = [
    `Midorie-${version}.dmg`,
    `Midorie-${version}.zip`,
    `Midorie-${version}.sha256`,
    "appcast.xml",
  ];
  return {
    tag_name: currentTag,
    draft: false,
    prerelease: false,
    assets: names.map((name, index) => ({
      name,
      size: sizeByName[name] ?? index + 1,
      state: "uploaded",
      url: `https://api.github.com/repos/${repository}/releases/assets/${index + 1}`,
      browser_download_url: `https://github.com/${repository}/releases/download/${currentTag}/${name}`,
    })),
  };
}
