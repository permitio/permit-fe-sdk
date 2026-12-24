# Permit.io frontend SDK 1.x

Use `permit-fe-sdk` to fetch permissions from your backend and decide which controls to
show in your app. Install the 1.x package with `npm install permit-fe-sdk@1` or
`yarn add permit-fe-sdk@1`.

**Enforce permissions on the server.** Authenticate each request, derive the user and tenant
from the session, and look up trusted attributes on the server. Check permission before reading
or modifying protected data. Keep your Permit API key and Policy Decision Point (PDP) on the
server. A caller can change browser state or send a request directly.

## Load and read permissions

Create one client per signed-in session. Give it the user ID from your authentication provider
and the URL of your backend route. Pass identifiers as plain strings without URL encoding.

```ts
import { Permit } from 'permit-fe-sdk';

const client = Permit({
  loggedInUser: 'alice',
  backendUrl: '/api/permissions',
  customRequestHeaders: { 'X-Request-ID': 'demo' },
  axiosConfig: { timeout: 5000 },
});

const documentKey = 'document:budget';
await client.loadLocalStateBulk([
  { action: 'read', resource: documentKey },
  { action: 'edit', resource: documentKey },
]);

const canEdit = client.check('edit', documentKey, {});
```

The load methods populate the client and return `Promise<void>`. Await the initial load before
calling `check`, which reads the cache synchronously. Use `addKeyToState` to refresh one decision.
After a successful load, call `reset()` before loading a new list.

On sign-out, reset the client and clear any UI state derived from it. Create a new client when
the user changes. The module exports `permitState` and `permitCaslState` refer to the latest
client and its rules. A destructured CommonJS import can retain an earlier value. Use the
returned client and its `getCaslJson()` method throughout the session.

## Implement the backend route

The example above sends `POST /api/permissions?user=alice` with this JSON body.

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

Return one boolean per item in request order. This response allows reading the document and
makes `canEdit` false.

```json
{ "permittedList": [true, false] }
```

A failed bulk request or a malformed decision list rejects the promise. Keep affected controls
hidden while loading and on failure. You can retry a failed bulk load.

For individual checks, return `{ "permitted": true }` when the action is allowed and
`{ "permitted": false }` when it is denied. The demo returns HTTP 403 for a single denial.

- `loadLocalState(checks)` sends a GET for each check, such as
  `GET /api/permissions?user=alice&action=read&resource=document:budget`.
  GET omits both attribute maps.
- `loadLocalState(checks, 'POST')` sends one POST per check to
  `/api/permissions?user=alice`. The body is one object from the array above, without the
  `resourcesAndActions` wrapper.

A missing decision defaults to `false`. Keep `defaultAnswerIfNotExist` at this value. In 1.x
the fallback can also apply to a failed single request, such as a network timeout.

## Use attributes and resource instances

For role-based checks (RBAC), supply the action and resource type. For relationship-based
checks (ReBAC), specify the instance. The string `document:budget` and the object
`{ type: 'document', key: 'budget' }` identify the same document.

For attribute-based checks (ABAC), use POST. Supply `userAttributes` on each item that needs
them. Neither load method copies those attributes from the `Permit()` options into the request.
This example uses a fresh client to load all three kinds of checks.

```ts
const permissions = Permit({ loggedInUser: 'alice', backendUrl: '/api/permissions' });
const resource = { type: 'document', key: 'budget' };
const userAttributes = { department: 'finance' };
const resourceAttributes = { classification: 'internal' };

await permissions.loadLocalStateBulk([
  { action: 'create', resource: 'document' },
  { action: 'read', resource },
  { action: 'edit', resource, userAttributes, resourceAttributes },
]);

const canCreate = permissions.check('create', 'document', {});
const canRead = permissions.check('read', 'document:budget', {});
const canEditBudget = permissions.check('edit', resource, userAttributes, resourceAttributes);
```

The three-argument form is `check(action, resource, resourceAttributes)`. For a per-item
user override, use `check(action, resource, userAttributes, resourceAttributes)` with the
same attribute maps as the original check. Use `{}` for an empty map.

In 1.x, `addKeyToState` takes resource attributes first, then user attributes. To refresh the
last decision and read it again, use the following calls.

```ts
await permissions.addKeyToState('edit', resource, resourceAttributes, userAttributes, 'POST');
const updated = permissions.check('edit', resource, userAttributes, resourceAttributes);
```

## Use CASL in React

If your app uses [CASL](https://casl.js.org/), build an ability from the current client's
rules. CASL rules contain `action`, `subject` and `inverted`. They omit attributes, so use
`check` when attributes distinguish decisions for the same action and subject.

This example mounts a fresh component when the user ID changes. Cleanup discards pending
results, and the button stays hidden until the backend grants the current user permission.

```jsx
import { useEffect, useState } from 'react';
import { Ability } from '@casl/ability';
import { Permit } from 'permit-fe-sdk';

export function DocumentActions({ userId }) {
  return userId ? <EditButton key={userId} userId={userId} /> : null;
}

function EditButton({ userId }) {
  const [ability, setAbility] = useState(null);

  useEffect(() => {
    const client = Permit({ loggedInUser: userId, backendUrl: '/api/permissions' });
    let active = true;
    client.loadLocalStateBulk([{ action: 'edit', resource: 'document:budget' }])
      .then(() => {
        if (active) setAbility(new Ability(client.getCaslJson()));
      })
      .catch(() => {
        if (active) setAbility(null);
      });

    return () => {
      active = false;
      client.reset();
    };
  }, [userId]);

  return ability?.can('edit', 'document:budget') ? <button>Edit</button> : null;
}
```

## Run the local demo

Use a test project and set `PERMIT_API_KEY` in the server environment. Follow the
[setup instructions](CONTRIBUTING.md) and run `pnpm --dir demo_server server` from the repo root.
Set the browser client's `backendUrl` to `http://127.0.0.1:4000/`.

The demo accepts user IDs and attributes from the browser for local experiments.
It uses the cloud PDP by default. Set `PERMIT_PDP_URL` to use your own PDP.
The allowed frontend origin defaults to `http://localhost:3000`. If needed, set
`DEMO_ORIGIN` to a single HTTP or HTTPS origin without a path or trailing slash.

## 1.x compatibility notes

- For custom headers, use `customRequestHeaders` as shown above. This option is deprecated,
  but 1.x ignores `axiosConfig.headers`. Use `axiosConfig` for timeouts and other Axios
  settings. For cross-origin session cookies, set `withCredentials: true` there and configure
  your trusted backend to allow credentialed requests from your frontend origin.
- The deprecated helpers are available from `permit-fe-sdk/lib/service`.
  `getBulkPermissionFromBE` returns the original response body. Its declared format is a
  boolean array. A backend that already sends a `permittedList` object keeps that shape.
  When switching to
  `client.loadLocalStateBulk`, update the backend to return `{ "permittedList": [true] }`
  for a batch of one. For single requests use `client.addKeyToState` in place of
  `getPermissionFromBE`. Read decisions with `client.check` instead of constructing cache
  keys with `generateStateKey`.

Ask questions in the
[Permit community][community].

[community]: https://permit-io.slack.com/join/shared_invite/zt-nz6yjgnp-RlP9rtOPwO0n0aH_vLbmBQ

## License

This SDK is licensed under the [Apache License, Version 2.0](LICENSE).

### Earlier MIT-licensed material

The following notice applies only to portions originally distributed under the MIT license.

```text
MIT License

Copyright (c) 2022-2026 Permit.io and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
