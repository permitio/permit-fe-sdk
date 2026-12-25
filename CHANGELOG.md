# Release history

## 2.0.0

### Breaking changes

- Failed checks deny access even when `defaultAnswerIfNotExist` is `true`. Only missing
  decisions use that default. A failed bulk load rejects and denies the requested checks.
- Move `customRequestHeaders` to `axiosConfig.headers`. Review any headers already there,
  since the SDK now sends them.
- Replace imports from `service` and `lib/service` with the `Permit` client. The package uses
  ESM and explicit exports. See the [migration guide](MIGRATION.md) for runtime requirements.
- For four-argument `check()` calls from 1.7.4, swap the last two arguments. Resource attributes
  now come third and user attributes fourth. POST requests use the client's user attributes
  when a check omits them.

### Browser integration

- Permission lookups match nested JSON objects regardless of property order.
- The [React](examples/react) and [Angular](examples/angular) examples show how to refresh
  CASL rules and clear permissions when users switch accounts.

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
