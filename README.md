# Permit.io frontend SDK

Use `permit-fe-sdk` to decide which controls to show in a web app. Fetch several permission
decisions from your backend in one request, then read them synchronously as the UI renders.

**Enforce permissions on the server.** A user can change browser state and call an endpoint
directly. Authenticate each request, derive the user and trusted attributes from the session,
and check the action on the server before reading or changing protected data. Keep the Permit
API key and the Policy Decision Point (PDP) behind that server.

## Install

```sh
npm install permit-fe-sdk
```

## Show an edit button

Give the SDK a signed-in user ID and a URL on your own backend. This example asks whether the
user can read and edit the same document. Keep the button hidden until the request succeeds.

```ts
import { Permit } from 'permit-fe-sdk';

const permissions = Permit({
  loggedInUser: 'alice',
  backendUrl: '/api/permissions',
  axiosConfig: { timeout: 5000 },
});

const documentKey = 'document:budget';
await permissions.loadLocalStateBulk([
  { action: 'read', resource: documentKey },
  { action: 'edit', resource: documentKey },
]);

const canEdit = permissions.check('edit', documentKey, {});
```

With the sample response below, `canEdit` is `false`. If the bulk request fails, keep the controls
hidden and handle the rejected promise in your application.

## Implement the backend route

The example sends `POST /api/permissions?user=alice` with this JSON body.

```json
{
  "resourcesAndActions": [
    {
      "action": "read",
      "resource": "document:budget",
      "userAttributes": {},
      "resourceAttributes": {}
    },
    {
      "action": "edit",
      "resource": "document:budget",
      "userAttributes": {},
      "resourceAttributes": {}
    }
  ]
}
```

Check each action against the authenticated user's permissions. Return one boolean per item,
in the same order, even when some checks deny access.

```json
{ "permittedList": [true, false] }
```

The [demo server](demo_server/app.ts) illustrates all three request shapes. It accepts user IDs
and attributes supplied by the browser so you can try different policies locally. Replace that
behavior with session checks and server-side attribute lookups in a production route.

| Method | Backend request | JSON response |
| --- | --- | --- |
| `loadLocalStateBulk(checks)` | One POST for all checks | `{ "permittedList": [true] }` |
| `loadLocalState(checks)` | GET with `user`, `action` and `resource` | `{ "permitted": true }` |
| `loadLocalState(checks, 'POST')` | POST per check with attributes | `{ "permitted": true }` |

Single checks treat HTTP 403 as a denial. The default for a missing decision is `false`.
Leave `defaultAnswerIfNotExist` at that value to keep controls hidden on a failed single request.
For cross-origin session cookies, use `axiosConfig.withCredentials` with a trusted backend and
configure its CORS policy accordingly. Set custom headers via `customRequestHeaders`.
The SDK ignores `axiosConfig.headers`.

## Use attributes and resource instances

A resource can be a type like `document` or a specific instance such as `document:budget`.
The object `{ type: 'document', key: 'budget' }` identifies the same instance.
For policies that use attributes, use POST. GET omits both attribute maps.

```ts
const resource = { type: 'document', key: 'budget' };
const attributes = { classification: 'internal' };
const user = { department: 'finance' };

await permissions.addKeyToState('read', resource, attributes, user, 'POST');
const canRead = permissions.check('read', resource, attributes, user);
```

Each client stores its own decisions. Pass the same resource and user attributes when reading
a decision. If you set `userAttributes` on the client, you can omit the last argument of
`check` unless the individual check overrides those attributes.

- Call one load method to initialize the client. Later loads on that client have no effect until
  you call `permissions.reset()`. Use `addKeyToState` to fetch or refresh one decision.
- Reset on sign-out and create a fresh client when the user changes. Keep the instance returned by
  `Permit()`. The exported `permitState` refers to the most recently created client.
- For [CASL](https://casl.js.org/), use `permissions.getCaslJson()` to read rules with `action`,
  `subject` and `inverted`. Those rules omit attributes. Use `check` when attributes distinguish
  decisions for the same action and resource.

## Run locally

From the repository root, use the Node version in `.nvmrc` and the pnpm version in `package.json`.
The tests run offline once dependencies are installed.

```sh
pnpm audit --audit-level=moderate
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm build
```

For a live demo, supply `PERMIT_API_KEY` through the server environment using a test project.
Start the server with `pnpm --dir demo_server server` and point `backendUrl` at
`http://127.0.0.1:4000/`. The demo uses the cloud PDP by default. To use your own, set
`PERMIT_PDP_URL`. The allowed frontend origin defaults to `http://localhost:3000`.
Set `DEMO_ORIGIN` to a single origin with no path if your frontend runs elsewhere.

See the [Permit documentation](https://docs.permit.io/), [contributor guide](CONTRIBUTING.md),
[release history](CHANGELOG.md) and [security policy](SECURITY.md).
