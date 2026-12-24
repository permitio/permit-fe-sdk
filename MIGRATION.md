# Moving from 1.x to 2.x

These instructions target the upcoming major version. Test the upgrade in your application
before changing the version used in production. Keep your current lockfile for rollback.
For agent-assisted upgrades, use the [migration skill](skills/permit-fe-sdk-migration/SKILL.md).

## Move headers into Axios

In 1.7.2, the client reads headers from `customRequestHeaders`. For example, this configuration
adds a request ID and a timeout.

```ts
import { Permit } from 'permit-fe-sdk';

const client = Permit({
  loggedInUser: 'alice',
  backendUrl: '/permissions',
  customRequestHeaders: { 'X-Request-ID': 'demo' },
  axiosConfig: { timeout: 5000 },
});

await client.loadLocalStateBulk([{ action: 'read', resource: 'document:budget' }]);
const allowed = client.check('read', 'document:budget', {});
```

In 2.x, move headers into `axiosConfig`. Review any previously ignored `axiosConfig.headers`
before upgrading. Preserve session settings such as `withCredentials` and `transformResponse`.
Keep Permit API keys on the server.

```ts
import { Permit } from 'permit-fe-sdk';

const client = Permit({
  loggedInUser: 'alice',
  backendUrl: '/permissions',
  axiosConfig: { headers: { 'X-Request-ID': 'demo' }, timeout: 5000 },
});

await client.loadLocalStateBulk([{ action: 'read', resource: 'document:budget' }]);
const allowed = client.check('read', 'document:budget');
```

## Replace service imports

Import `Permit` from the package root. The deprecated `service` and `lib/service` paths
are gone, including their `.js` forms. The lower-level `permit-fe-sdk/lib/transport` export
does not manage the client's cache or CASL rules. Use the client methods below for UI checks.
The load methods return `Promise<void>`. Read decisions from the same client after awaiting
the request.

| Former helper             | Client API                                                           |
| ------------------------- | -------------------------------------------------------------------- |
| `getPermissionFromBE`     | `await client.addKeyToState(action, resource)`, then `check`         |
| `getBulkPermissionFromBE` | `await client.loadLocalStateBulk(checks)`, then `check` per item     |
| `generateStateKey`        | `client.check(action, resource, resourceAttributes, userAttributes)` |

The 1.7.2 bulk helper returned the response body directly. If your route or `transformResponse`
returns a bare array such as `[true, false]`, change it to `{ "permittedList": [true, false] }`.
Send one boolean per item in request order. The 2.x client rejects a bare array.

The first nonempty load initializes the client. Overlapping loads share the original promise
and ignore their own lists. After success, call `reset()` before replacing the entire list or
use `addKeyToState` to refresh one decision. A rejected bulk load can be retried directly.

## Review attributes and session state

The 1.7.2 declaration labeled the third argument of `check` as user attributes, while the
implementation read resource attributes there. In 2.x pass resource attributes third and
user attributes fourth, matching `addKeyToState`. Use POST for attribute checks. GET sends
only the user, action and resource.

In 1.7.2, both load methods sent an empty user attribute map on POST when a check omitted
`userAttributes`. In 2.x, both send the client's defaults in that case. Review which fields
will reach your backend. Per-check attributes replace the defaults. To send an empty map,
set `userAttributes: {}` on the check and pass `{}` as the fourth argument of `check`.

Use JSON-serializable attribute values. Check for `bigint` values and circular references.
If one entry prevents serialization, the load rejects and the SDK denies the other checks
in the batch. Keep the affected controls hidden until a corrected load succeeds.

Treat state keys as opaque. Rebuild the cache at upgrade and on user changes. Treat the
client's configuration as a snapshot of one session. Call `reset()` on sign-out and create
a new client when the user or credentials change.

The SDK owns the live rules array returned by `getCaslJson()`. The `permitCaslState` export
refers to the latest client's rules. Copy the rules before sorting or editing them. Update
your CASL ability after loading, refreshing or resetting. CASL rules omit attributes, so use
`check` for attribute-dependent UI.

## Verify the integration

- Use a bundler that supports ESM and package exports. For Node tooling use 22.13+ on 22.x,
  24.x or 26+. Test the package with your application's actual build.
- Check a known allow and deny, including a resource key containing a colon. Verify the backend
  returns one boolean per item in order. Pass raw identifiers to the SDK without URL encoding.
- Test a missing entry, HTTP 403, HTTP 500 and malformed data. Only missing entries use
  `defaultAnswerIfNotExist`. Single failures store a denial. Failed batches deny the requested
  checks and reject. Catch the error and retry the load if appropriate. Use
  `error.response?.status` when available. Raw Axios request and response data are omitted.
- Verify that a late response after sign-out cannot grant access to a new session. Confirm that
  protected server routes enforce permissions independently of what the browser displays.

If a check fails, restore the prior dependency manifest, lockfile and client code together,
rebuild, and repeat your session and permission checks. Never reuse cached state across versions.
