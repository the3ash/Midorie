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

test("rejects a zero-item production feed", async () => {
  const candidate = appcast({ dmgSize: 20 });
  const emptyFeed = "<rss><channel><title>Midorie Updates</title></channel></rss>";
  await assert.rejects(
    guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(emptyFeed) }),
    /exactly one item/,
  );
});

test("rejects a candidate that does not match the requested tag", async () => {
  await assert.rejects(
    guardProduction({
      candidateAppcast: appcast({ dmgSize: 20 }),
      tag: "v1.2.4",
      feedUrl: "https://updates.example/appcast.xml",
      fetchImpl: async () => assert.fail("production must not be read"),
    }),
    /does not match --tag/,
  );
});

test("allows exact immutable reruns and strict version/build upgrades", async () => {
  const candidate = appcast({ dmgSize: 20 });
  assert.equal(await guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(candidate) }), "same-release");
  const older = appcast({ version: "1.2.2", build: "122", dmgSize: 20 });
  assert.equal(await guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(older) }), "upgrade");
});

test("rejects different bytes for the same Release version and build", async () => {
  const candidate = appcast({ dmgSize: 20 });
  const changed = candidate.replace("- English", "- Changed");
  await assert.rejects(
    guardProduction({
      candidateAppcast: candidate,
      feedUrl: "https://updates.example/appcast.xml",
      fetchImpl: async () => response(changed),
    }),
    /must be byte-identical/,
  );
});

test("rejects version and build downgrades independently", async () => {
  const candidate = appcast({ dmgSize: 20 });
  const newerVersion = appcast({ version: "1.2.4", build: "122", dmgSize: 20 });
  const newerBuild = appcast({ version: "1.2.2", build: "124", dmgSize: 20 });
  await assert.rejects(guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(newerVersion) }), /strictly newer/);
  await assert.rejects(guardProduction({ candidateAppcast: candidate, feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response(newerBuild) }), /strictly newer/);
});

test("fails closed when production cannot be read", async () => {
  await assert.rejects(
    guardProduction({ candidateAppcast: appcast({ dmgSize: 20 }), feedUrl: "https://updates.example/appcast.xml", fetchImpl: async () => response("forbidden", 403) }),
    /HTTP 403/,
  );
});

test("post-deploy verification requires exact bytes and headers", async () => {
  const candidate = appcast({ dmgSize: 20 });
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

test("post-deploy verification tolerates stale edges until exact bytes propagate", async () => {
  const candidate = appcast({ dmgSize: 20 });
  let requestCount = 0;
  await verifyProduction({
    candidateAppcast: candidate,
    feedUrl: "https://updates.example/appcast.xml",
    attempts: 3,
    fetchImpl: async () => {
      requestCount += 1;
      return response(requestCount < 3 ? `${candidate}\n` : candidate);
    },
    wait: async () => {},
  });
  assert.equal(requestCount, 3);
});
