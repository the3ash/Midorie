import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflow = await readFile(new URL("../../../.github/workflows/deploy-update-feed.yml", import.meta.url), "utf8");

test("supports only the publication dispatch and an explicit manual recovery tag", () => {
  assert.match(workflow, /repository_dispatch:\n\s+types:\n\s+- midorie_release_published/);
  assert.match(workflow, /workflow_dispatch:\n\s+inputs:\n\s+tag:/);
  assert.match(workflow, /REPOSITORY_DISPATCH_TAG: \$\{\{ github\.event\.client_payload\.tag \}\}/);
  assert.match(workflow, /WORKFLOW_DISPATCH_TAG: \$\{\{ inputs\.tag \}\}/);
  assert.doesNotMatch(workflow, /\n\s+push:/);
  assert.doesNotMatch(workflow, /\n\s+release:/);
});

test("uses pinned actions, read-only GitHub access, and the production Environment", () => {
  assert.match(workflow, /permissions:\n\s+contents: read/);
  assert.match(workflow, /environment: production/);
  assert.match(workflow, /actions\/checkout@[0-9a-f]{40} # v6\.0\.2/);
  assert.match(workflow, /actions\/setup-node@[0-9a-f]{40} # v7\.0\.0/);
  assert.match(workflow, /node-version: "24"/);
  assert.match(workflow, /persist-credentials: false/);
});

test("validates the immutable Release and production state around deployment", () => {
  const orderedMarkers = [
    "npm test",
    "node fetch-release.mjs",
    "npm run check",
    "--mode guard",
    "npm run deploy",
    "--mode verify",
  ];
  let previous = -1;
  for (const marker of orderedMarkers) {
    const index = workflow.indexOf(marker);
    assert.ok(index > previous, `${marker} must appear in fail-closed order`);
    previous = index;
  }
  assert.match(workflow, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(workflow, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ vars\.CLOUDFLARE_ACCOUNT_ID \}\}/);
  assert.match(workflow, /group: midorie-production-update-feed/);
  assert.match(workflow, /cancel-in-progress: false/);
});

test("exposes Cloudflare credentials only to the deployment step", () => {
  const stepsStart = workflow.indexOf("\n    steps:");
  const deployStart = workflow.indexOf("      - name: Deploy the verified feed atomically");
  const verifyStart = workflow.indexOf("      - name: Verify the production feed");
  assert.ok(stepsStart > 0 && deployStart > stepsStart && verifyStart > deployStart);

  const jobConfiguration = workflow.slice(0, stepsStart);
  const deployStep = workflow.slice(deployStart, verifyStart);
  assert.doesNotMatch(jobConfiguration, /CLOUDFLARE_(?:API_TOKEN|ACCOUNT_ID)/);
  assert.match(deployStep, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(deployStep, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ vars\.CLOUDFLARE_ACCOUNT_ID \}\}/);
  assert.equal(workflow.match(/secrets\.CLOUDFLARE_API_TOKEN/g)?.length, 1);
  assert.equal(workflow.match(/vars\.CLOUDFLARE_ACCOUNT_ID/g)?.length, 1);
});
