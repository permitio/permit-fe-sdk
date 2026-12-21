import { type ActionResourceSchema, Permit, type PermitCheckSchema } from 'permit-fe-sdk';

const client: PermitCheckSchema = Permit({
  loggedInUser: 'alice',
  backendUrl: '/permissions',
  customRequestHeaders: { 'X-Request-ID': 'demo' },
  axiosConfig: { withCredentials: true },
});
const check: ActionResourceSchema = { action: 'read', resource: { type: 'document', key: 'one' } };
await client.loadLocalState([check], 'POST');
const allowed: boolean = client.check(check.action, check.resource);
if (allowed) client.reset();
