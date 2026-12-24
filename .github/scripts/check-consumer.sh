#!/usr/bin/env bash
set -euo pipefail

printf '%s  %s\n' "$EXPECTED_SHA256" candidate/sdk.tgz | sha256sum --check -
consumer=$(mktemp -d "$RUNNER_TEMP/consumer.XXXXXXXX")
tsc="$PWD/node_modules/.bin/tsc"
mkdir "$consumer/tests"
cp candidate/sdk.tgz candidate/sbom.cdx.json tsconfig.json tsconfig.consumer.json "$consumer/"
cp tests/consumer.ts "$consumer/tests/"
cd "$consumer"
cat >package.json <<'JSON'
{"private":true,"type":"module","dependencies":{"permit-fe-sdk":"file:sdk.tgz"}}
JSON
printf 'minimumReleaseAge: 10080\nignoreScripts: true\nengineStrict: true\n' >pnpm-workspace.yaml
pnpm install --lockfile-only --ignore-scripts
pnpm audit --audit-level=moderate
pnpm install --frozen-lockfile --ignore-scripts
pnpm sbom --prod --lockfile-only --sbom-format cyclonedx --sbom-spec-version 1.6 --out installed.json
# Only the consumer itself is outside the SDK dependency graph.
jq -e --slurpfile sdk sbom.cdx.json '
  def graph: map(.dependsOn |= sort) | sort_by(.ref);
  .metadata.component["bom-ref"] as $consumer |
  (.dependencies | map(select(.ref != $consumer)) | graph) == ($sdk[0].dependencies | graph)
' installed.json
"$tsc" -p tsconfig.consumer.json
node --input-type=module -e '
  import { Permit } from "permit-fe-sdk";
  import assert from "node:assert/strict";
  import { cpSync, mkdtempSync } from "node:fs";
  import { createRequire } from "node:module";
  import { dirname, join } from "node:path";
  const require = createRequire(import.meta.url);
  assert.equal(typeof Permit, "function");
  assert.equal(require("permit-fe-sdk").Permit, Permit);
  const sdk = require("permit-fe-sdk");
  for (const entry of ["lib", "lib/", "lib/index", "lib/index.js"]) {
    assert.equal(require("permit-fe-sdk/" + entry), sdk);
  }
  assert.equal(require("permit-fe-sdk/package"), require("permit-fe-sdk/package.json"));
  for (const entry of ["index", "types", "transport", "service"]) {
    const path = "permit-fe-sdk/lib/" + entry;
    assert.equal((await import(path + ".js")).default, require(path));
    assert.equal(require(path + ".js"), require(path));
  }
  assert.equal(typeof require("permit-fe-sdk/lib/service").generateStateKey, "function");

  // Jest 27 and 28 cannot resolve package imports. Load both entries without the manifest
  // next to the installed SDK so they still resolve the same dependencies.
  const root = dirname(require.resolve("permit-fe-sdk/package.json"));
  const legacy = mkdtempSync(join(dirname(root), "legacy-"));
  cpSync(join(root, "lib"), legacy, { recursive: true });
  assert.equal(typeof require(legacy).Permit, "function");
  assert.equal(typeof require(join(legacy, "service")).getBulkPermissionFromBE, "function");
'
