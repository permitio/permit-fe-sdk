# Release history

## Unreleased · 2.x

- Move request headers to `axiosConfig.headers` and remove the deprecated service helpers.
- Deny failed checks even when the default for a missing decision is `true`.
  Invalid bulk responses reject without granting partial results.
- Isolate clients, preserve the latest refresh across overlapping requests and reset safely.
- Match nested attributes by JSON value and encode query parameters once.

Read the [migration guide](MIGRATION.md) for the new imports, runtime and error behavior.

## Unreleased · 1.x

- Fix cross-session state and ignore stale responses after a reset or a newer check.
- Validate decisions and encode identifiers while retaining CommonJS and the legacy helpers.
- Update Axios within the 0.x line and use the Node SDK bulk API in the demo.
- Align the package metadata with the Apache 2.0 repository license.

## [1.7.2](https://github.com/permitio/permit-fe-sdk/releases/tag/1.7.2)

Single permission checks can use POST to send user and resource attributes.
GET remains the default for single checks.

## [1.7.1](https://github.com/permitio/permit-fe-sdk/releases/tag/1.7.1)

The client accepts Axios configuration for settings such as cross-origin credentials
and timeouts. Releases use npm trusted publishing.

## Earlier release candidates

[1.6.1-rc.1](https://github.com/permitio/permit-fe-sdk/releases/tag/1.6.1-rc.1) and
[1.5.1-rc.1](https://github.com/permitio/permit-fe-sdk/releases/tag/1.5.1-rc.1)
point to the same commit introducing the release workflow.
