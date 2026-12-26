# Contributing to the Permit.io UI Permissions SDK

Use a feature branch and open a pull request against `main`. Follow the
[code of conduct](CODE_OF_CONDUCT.md). For security issues, use the
[private reporting process](SECURITY.md).

## Set up a checkout

Use the Node.js version in `.nvmrc` and the pnpm version in `package.json`. Run these commands
from the repository root. The first hook run downloads the tools pinned in
`.pre-commit-config.yaml`. Workflow tests also use Bash, Git, jq and curl.

```sh
pnpm audit --audit-level=moderate
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec prek install
pnpm exec prek run --all-files
pnpm test
pnpm build
pnpm --dir examples build
node --test .github/scripts/*.test.ts
```

The SDK build generates `lib/API.md` from its public declarations. Both the
[React](examples/react/README.md) and [Angular](examples/angular/README.md) apps use the local
SDK. Angular's template compiler requires a separate TypeScript version.

The SDK, demo and examples share a workspace lockfile. Commit changes to `pnpm-lock.yaml` with the
manifest change. Keep lifecycle scripts disabled during installation.

## Check your changes

- Run `pnpm lint`, `pnpm format:check` and `pnpm typecheck` for the SDK and demo.
  Use `pnpm format` to apply the formatter.
- Add tests beside the affected code. Use local stubs for external services and cover the
  deny and error cases. Tests require no credentials.
- Explain any change to request or response formats in the [README](README.md).
  For local testing with a live PDP, follow the demo instructions there.

## Slack messages

The [`slack-notify`](https://github.com/permitio/actions/tree/main/slack-notify) action words
and posts the Slack messages of three workflows:

- `security.yml` posts the weekly scan to the security channel when it has something to report.
  A clean scan posts nothing.
- `release.yml` posts each release or failed release to the R&D channel.
- `ci.yml` posts a run on `main` that did not pass to the R&D channel.

To change a message, edit the `config` of its step. The README of the action lists the options.
With `dry-run: true` the action posts nothing, sets the message as its output `payload`, and fails
if the configuration is wrong. The run logs of this repository are public, so do not print the
message of the security scan.

## Release process for maintainers

Merging a pull request does not publish the package. For a separately approved release, first
merge a reviewed version change with release notes and wait for the commit's CI check to pass.
The tag must match `package.json`, with an optional leading `v`. Mark versions ending in
`-alpha.N`, `-beta.N` or `-rc.N` as prereleases in GitHub.

Publishing a GitHub release triggers [release.yml](.github/workflows/release.yml). The workflow
tests and packs the SDK, checks the archive and dependency inventory, and publishes through
npm trusted publishing from the `production` environment. It then downloads the package and
verifies its contents and attestations. If verification fails, inspect the failure before
retrying. A rerun checks an existing npm version against the tested archive and refuses to
replace different bytes.
