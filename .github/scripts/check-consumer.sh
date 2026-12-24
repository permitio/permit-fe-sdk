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
  import { createRequire } from "node:module";
  const require = createRequire(import.meta.url);
  assert.equal(typeof Permit, "function");
  assert.equal(require("permit-fe-sdk").Permit, Permit);
  for (const entry of ["index", "types", "transport"]) {
    const path = "permit-fe-sdk/lib/" + entry;
    const loaded = await import(path);
    assert.equal(await import(path + ".js"), loaded);
    assert.equal(require(path + ".js"), require(path));
  }
  for (const removed of ["service", "service.js", "lib/service", "lib/service.js"]) {
    const path = "permit-fe-sdk/" + removed;
    const expected = { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" };
    await assert.rejects(import(path), expected);
    assert.throws(() => require(path), expected);
  }
'
