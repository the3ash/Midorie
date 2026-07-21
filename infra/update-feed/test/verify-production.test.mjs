import assert from "node:assert/strict";
import test from "node:test";

import { guardProduction, verifyProduction } from "../verify-production.mjs";
import { appcast } from "../test-support/helpers.mjs";

const headers = {
  "Content-Type": "application/rss+xml; charset=utf-8",
  "Cache-Control": "public, max-age=0, must-revalidate",
  "X-Content-Type-Options": "nosniff",
};
const response = (body, status = 200, responseHeaders = headers) =>
  new Response(body, { status, headers: responseHeaders });

test("allows first deployment over the structurally valid empty placeholder", async () => {
  const candidate = appcast({ zipSize: 20 });
  const placeholder = "<rss><channel><title>Midorie Updates</title></channel></rss>";
  assert.equal(await guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(placeholder) }), "placeholder");
});

test("allows exact immutable reruns and strict version/build upgrades", async () => {
  const candidate = appcast({ zipSize: 20 });
  assert.equal(await guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(candidate) }), "same-release");
  const older = appcast({ version: "1.2.2", build: "122", zipSize: 20 });
  assert.equal(await guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(older) }), "upgrade");
});

test("rejects version and build downgrades independently", async () => {
  const candidate = appcast({ zipSize: 20 });
  const newerVersion = appcast({ version: "1.2.4", build: "122", zipSize: 20 });
  const newerBuild = appcast({ version: "1.2.2", build: "124", zipSize: 20 });
  await assert.rejects(guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(newerVersion) }), /strictly newer/);
  await assert.rejects(guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(newerBuild) }), /strictly newer/);
});

test("fails closed when production cannot be read", async () => {
  await assert.rejects(
    guardProduction({ candidateAppcast: appcast({ zipSize: 20 }), feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response("forbidden", 403) }),
    /HTTP 403/,
  );
});

test("post-deploy verification requires exact bytes and headers", async () => {
  const candidate = appcast({ zipSize: 20 });
  await verifyProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", attempts: 1, fetchImpl: async () => response(candidate) });
  await assert.rejects(
    verifyProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", attempts: 1, fetchImpl: async () => response(`${candidate}\n`) }),
    /differs/,
  );
  await assert.rejects(
    verifyProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", attempts: 1, fetchImpl: async () => response(candidate, 200, {}) }),
    /Content-Type/,
  );
});
