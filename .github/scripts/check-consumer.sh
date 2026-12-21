#!/usr/bin/env bash
set -euo pipefail

printf '%s  %s\n' "$EXPECTED_SHA256" candidate/sdk.tgz | sha256sum --check -
consumer=$(mktemp -d "$RUNNER_TEMP/consumer.XXXXXXXX")
cp candidate/sdk.tgz "$consumer/"
cd "$consumer"
echo '{"private":true,"dependencies":{"permit-fe-sdk":"file:sdk.tgz"}}' >package.json
printf 'minimumReleaseAge: 10080\nignoreScripts: true\nengineStrict: true\n' >pnpm-workspace.yaml
pnpm install --lockfile-only --ignore-scripts
pnpm audit --audit-level=moderate
pnpm install --frozen-lockfile --ignore-scripts
node --input-type=module -e '
  import { Permit } from "permit-fe-sdk";
  import { strictEqual } from "node:assert";
  import { createRequire } from "node:module";
  strictEqual(typeof Permit, "function");
  strictEqual(createRequire(import.meta.url)("permit-fe-sdk").Permit, Permit);
'
