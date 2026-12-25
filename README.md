# Permit.io UI Permissions SDK

`permit-fe-sdk` helps JavaScript and TypeScript web apps decide which controls to show or
enable for the signed-in user. For example, Alice can read the budget document but can't
edit it. Your app can show her the document in read-only mode and hide the **Edit** button.

## How it works

1. **In the browser**, create a client with `Permit()` for the current session.
   `loadLocalStateBulk()` asks your backend about several permissions in one request,
   such as whether Alice can `read` and `edit` the resource `document:budget`.
2. **On your server**, check each action and resource with Permit and return one boolean
   per check. The Permit Node.js SDK (`permitio`) provides `bulkCheck()` for this step.
3. **When rendering the UI**, call `check()` to read the answer from the browser client's
   cache. You can call it on every render without making another network request.

**Enforce permissions on the server.** Anyone can call your API directly, even if you hide
the button. Authenticate each request and check permission before reading or changing data.
Keep your Permit API key and Policy Decision Point (PDP) on the server side.

## Which package do I need?

| Package | Use it to | Runs in |
| --- | --- | --- |
| `permit-fe-sdk`, the UI Permissions SDK | Show or hide parts of your own UI by the user's permissions | The browser |
| [`@permitio/permit-js`][elements-sdk], the Elements SDK | Log users in to Permit Elements and show an Element in your page | The browser |
| [`permitio`][node-sdk], the Node.js SDK | Check permissions, sync users and create the Elements login on your server | Node.js |

`permitio` needs a Permit API key, so never load it in a page. For other server languages, see
the [SDK overview][sdks].

[elements-sdk]: https://www.npmjs.com/package/@permitio/permit-js
[node-sdk]: https://www.npmjs.com/package/permitio
[sdks]: https://docs.permit.io/sdk/sdks-overview/

## Check whether to show the Edit button

Install the 2.x SDK with `npm install permit-fe-sdk@2`. If you're using 1.x, read the
[migration guide][migration] before upgrading.

[migration]: https://github.com/permitio/permit-fe-sdk/blob/main/MIGRATION.md

Point `backendUrl` at your own permissions endpoint. Keep the button hidden until the
server confirms that Alice can edit the document.

```ts
import { Permit } from 'permit-fe-sdk';

const permissions = Permit({
  loggedInUser: 'alice',
  backendUrl: '/api/permissions',
  axiosConfig: { timeout: 5000, headers: { 'X-Request-ID': 'demo' } },
});

const documentKey = 'document:budget';
await permissions.loadLocalStateBulk([
  { action: 'read', resource: documentKey },
  { action: 'edit', resource: documentKey },
]);

const canReadBudget = permissions.check('read', documentKey);
const canEditBudget = permissions.check('edit', documentKey);
```

With the response below, `canReadBudget` is `true` and `canEditBudget` is `false`. If the bulk
request fails, keep the controls hidden and handle the rejected promise in your application.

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

The [demo server][demo] uses the Node.js SDK's `bulkCheck()` for a batch, including
a batch of one. It uses `check()` for single checks. This demo trusts the user and attributes
from the browser for local experiments. In production, derive the user and tenant from the
authenticated session and look up trusted attributes on the server.

[demo]: https://github.com/permitio/permit-fe-sdk/blob/main/demo_server/app.ts

| Method                           | Backend request                          | JSON response                 |
| -------------------------------- | ---------------------------------------- | ----------------------------- |
| `loadLocalStateBulk(checks)`     | One POST for all checks                  | `{ "permittedList": [true] }` |
| `loadLocalState(checks)`         | GET with `user`, `action` and `resource` | `{ "permitted": true }`       |
| `loadLocalState(checks, 'POST')` | POST per check with attributes           | `{ "permitted": true }`       |

The SDK caches a grant only for an explicit `true` in a successful HTTP response. Single checks
cache a denial for network failures, HTTP errors and malformed replies. A valid batch can mix
grants and denials. A failed bulk load rejects and denies the requested checks. Even one
missing or malformed decision invalidates the entire batch. Handle the rejection and retry
if appropriate. The error may include `error.response.status`.

`defaultAnswerIfNotExist` applies only to a missing cache entry and defaults to `false`.
Keep that default to hide controls until a decision arrives. Use `axiosConfig.headers` for
custom headers. For cross-origin session cookies, use `axiosConfig.withCredentials` with a
trusted backend and configure its CORS policy accordingly.

## Use attributes and resource instances

A resource can be a type like `document` or a specific instance such as `document:budget`.
The object `{ type: 'document', key: 'budget' }` identifies the same instance.
For policies that use attributes, use POST. GET omits both attribute maps. Pass JSON-serializable
attributes. A `bigint` value or a circular reference can prevent the entire batch from loading.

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

- Initialize with one nonempty load. Overlapping loads wait for that same request and ignore
  their own lists. After success, use `reset()` before loading a new list.
- Use `addKeyToState` to fetch or refresh a decision. For the same user, resource, action and
  attributes, the most recently started request wins, even if an older one finishes later.
- Keep the client returned by `Permit()` for one session. Treat its configuration as a snapshot.
  Reset on sign-out and create a fresh client when the user or credentials change. The exported
  `permitState` refers to the most recently created client.
- For [CASL](https://casl.js.org/), `permissions.getCaslJson()` returns a live array of rules
  with `action`, `subject` and `inverted`. The SDK owns this array. Copy the rules before editing
  or sorting them. Refresh your CASL ability after a load, a refresh or a reset. Rules omit
  attributes, so use `check` when attributes distinguish decisions for the same action and resource.

## Run locally

Try the [React][react] or [Angular][angular] example with the local demo server.
Both use CASL and clear permissions when switching users.

[react]: https://github.com/permitio/permit-fe-sdk/tree/main/examples/react
[angular]: https://github.com/permitio/permit-fe-sdk/tree/main/examples/angular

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

See the [Permit documentation](https://docs.permit.io/), [contributor guide][contributing],
[release history][changelog] and [security policy][security].

[contributing]: https://github.com/permitio/permit-fe-sdk/blob/main/CONTRIBUTING.md
[changelog]: https://github.com/permitio/permit-fe-sdk/blob/main/CHANGELOG.md
[security]: https://github.com/permitio/permit-fe-sdk/blob/main/SECURITY.md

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
