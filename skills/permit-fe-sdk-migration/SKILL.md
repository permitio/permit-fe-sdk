---
name: permit-fe-sdk-migration
description: >-
  Upgrade a web application from permit-fe-sdk 1.x to 2.x, including permission checks,
  Axios headers, service imports, session resets and CASL rules.
---

# Migrate a browser client to 2.x

Identify `permit-fe-sdk` in the application manifest, lockfile, imports and wrappers.
`permitio` is the Node SDK and `@permitio/permit-js` handles Elements. Leave those
dependencies in place when working on the browser client.

Use the application's package manager and a verified 2.x version or the supplied local
archive. Keep the old manifest and lockfile available for rollback. Check ESM and package
exports in the application's bundler.

- Move `customRequestHeaders` to `axiosConfig.headers`. Review previously ignored headers
  before enabling them. Keep credentials, timeout and response transforms used by the app.
- Replace imports from `service` and `lib/service`, including their `.js` forms, with the root
  `Permit` factory. The lower-level `lib/transport` export does not maintain client state.
  Await `loadLocalStateBulk` for a batch or `loadLocalState` for single requests. Both loaders
  initialize once and return no decisions. Reset before replacing a successfully loaded list.
  Use `addKeyToState` to refresh one check.
- Check the backend and `transformResponse` for a bare array returned to the old bulk helper.
  The 2.x client requires an object such as `{ "permittedList": [true, false] }` with one
  boolean per check in request order.
- Read with `check(action, resource, resourceAttributes, userAttributes)` on the same client.
  Swap the last two arguments of four-argument `check` calls from 1.7.4. Keep the order for
  three-argument calls and `addKeyToState`. Test a denial with distinct attribute maps to
  catch cache misses. Use POST for attribute checks. Remove code that builds state keys or
  persists the old cache.
- Review client-level `userAttributes`. Unlike 1.7.2, both loaders now send those defaults
  on POST when a check omits them. Use a matching empty map on load and lookup to opt out.
  Pass JSON-serializable values. Check for big integers and circular references.
- Treat client configuration as a snapshot of one session. Reset on sign-out and create a
  new client when the user or credentials change. Update CASL with `getCaslJson()` after
  changes. Copy the SDK's live rules before editing or sorting. Use `check` when attributes
  distinguish otherwise identical rules.
- Keep the UI denied during initialization. Single failures deny. Failed batches deny and
  reject, so handle the rejection before retrying. Only a cache miss uses the fallback.
  Keep permission enforcement and Permit tokens on the server.

Run the application's type check, production build and permission tests. Verify mixed
allow and deny order, HTTP failures and sign-out during a request. Check that a malformed
decision or an unserializable entry denies the entire batch, including valid checks.
Check that an old response cannot enable controls in a new session. Report any unverified
paths and keep releases separate from the application edit.
