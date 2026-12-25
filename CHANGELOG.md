# Release history

## Unreleased · 2.x

- Move request headers to `axiosConfig.headers` and remove the deprecated service helpers.
- Deny failed checks even when the default for a missing decision is `true`.
  Invalid bulk responses reject without granting partial results.
- Isolate clients, preserve the latest refresh across overlapping requests and reset safely.
- Match nested attributes by JSON value and encode query parameters once.

Read the [migration guide](MIGRATION.md) for the new imports, runtime and error behavior.

## 1.7.4

This is the last planned 1.x patch. It keeps the existing browser API and CommonJS entry points.

Version 1.7.3 was never published to npm. This release includes its SDK changes and fixes the
publish command to use the local tarball. CI now checks that npm can read it before approval.

### Changes since 1.7.2

- Keep each client's permissions separate and ignore stale responses after a reset or a newer check.
- Validate permission responses and encode identifiers in request URLs.
- Keep the client and legacy service helpers loadable in Jest 27, 28 and 29.
- Update Axios to 0.36.0 and use the Node.js SDK's `bulkCheck()` in the demo server.
- Align the npm package metadata with the repository's Apache 2.0 license.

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
