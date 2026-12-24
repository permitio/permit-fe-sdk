import { type ActionResourceSchema, Permit, type PermitCheckSchema } from 'permit-fe-sdk';
import {
  generateStateKey,
  getBulkPermissionFromBE,
  getPermissionFromBE,
} from 'permit-fe-sdk/lib/service';

declare module 'permit-fe-sdk' {
  interface PermitStateSchema {
    example?: boolean;
  }
}

const client: PermitCheckSchema = Permit({
  loggedInUser: 'alice',
  backendUrl: '/permissions',
  customRequestHeaders: { 'X-Request-ID': 'demo' },
  axiosConfig: { withCredentials: true },
});
const check: ActionResourceSchema = { action: 'read', resource: { type: 'document', key: 'one' } };
await client.loadLocalState([check], 'POST');
const allowed: boolean = client.check(check.action, check.resource, {});
if (allowed) client.reset();

const key: string = generateStateKey(check.action, check.resource);
const decision: boolean = await getPermissionFromBE(
  '/permissions',
  'alice',
  check.action,
  check.resource,
  false,
);
const batch: boolean[] = await getBulkPermissionFromBE('/permissions', 'alice', [check]);
client.state[key] = decision && batch[0] === true;
client.state.example = allowed;
