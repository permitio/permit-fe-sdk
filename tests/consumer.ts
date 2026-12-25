import {
  type ActionResourceSchema,
  type CaslPermissionSchema,
  Permit,
  type PermitCheckSchema,
  type PermitProps,
} from 'permit-fe-sdk';
import { resourceKey } from 'permit-fe-sdk/lib/transport.js';
import type { Resource } from 'permit-fe-sdk/lib/types';

const options: PermitProps = {
  loggedInUser: 'alice',
  backendUrl: '/permissions',
  axiosConfig: { headers: { 'X-Request-ID': 'demo' }, withCredentials: true },
};
const client: PermitCheckSchema = Permit(options);
const resource: Resource = { type: 'document', key: 'one' };
const check: ActionResourceSchema = { action: 'read', resource };
await client.loadLocalState([check], 'POST');
const allowed: boolean = client.check(check.action, resourceKey(resource));
if (allowed) await client.addKeyToState('edit', resource);
client.reset();
await client.loadLocalStateBulk([check]);
const rules: CaslPermissionSchema[] = client.getCaslJson();
if (rules.length > 0) client.reset();

// @ts-expect-error Headers are only accepted via axiosConfig.headers.
Permit({ ...options, customRequestHeaders: {} });
// @ts-expect-error The deprecated service helpers are no longer exported.
await import('permit-fe-sdk/service');
