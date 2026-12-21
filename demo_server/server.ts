import { Permit } from 'permitio';
import { createApp } from '#app';

const { PERMIT_API_KEY, PERMIT_PDP_URL, DEMO_ORIGIN } = process.env;
if (!PERMIT_API_KEY) {
  throw new Error('Set PERMIT_API_KEY in the demo server environment before starting.');
}

const permit = new Permit({
  token: PERMIT_API_KEY,
  pdp: PERMIT_PDP_URL ?? 'https://cloudpdp.api.permit.io',
  log: { level: 'silent' },
});

createApp(permit, DEMO_ORIGIN).listen(4000, '127.0.0.1');
