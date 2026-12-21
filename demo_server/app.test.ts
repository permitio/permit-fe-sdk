import { once } from 'node:events';
import { createServer } from 'node:http';
import { Permit } from 'permit-fe-sdk';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '#app';

const check = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
const app = createApp({ check });
const server = createServer(app);
let backendUrl = '';

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected an HTTP server');
  backendUrl = `http://127.0.0.1:${address.port}/`;
});
afterAll(async () => {
  server.close();
  await once(server, 'close');
});

describe('demo backend', () => {
  it.each(['*', 'file:///tmp', 'https://example.test/app', 'https://one.test,https://two.test'])(
    'rejects invalid CORS origin %s',
    (origin) => {
      expect(() => createApp({ check }, origin)).toThrow('DEMO_ORIGIN');
    },
  );

  it('allows browser access only from the selected origin', async () => {
    for (const origin of ['http://localhost:3000', 'https://other.example']) {
      const response = await fetch(backendUrl, {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
      });
      const allowed = response.headers.get('access-control-allow-origin');
      if (origin === 'http://localhost:3000') expect(allowed).toBe(origin);
      else expect(allowed).toBeNull();
    }
  });

  it('round-trips GET, POST and bulk decisions without a live PDP', async () => {
    const loggedInUser = 'user+one@example.test';
    const client = Permit({ backendUrl, loggedInUser, userAttributes: { department: 'sales' } });
    const resource = { type: 'document', key: 'q3#draft&final' };
    await client.addKeyToState('view', resource);
    expect(client.check('view', resource)).toBe(true);
    expect(check).toHaveBeenCalledWith(loggedInUser, 'view', 'document:q3#draft&final');

    check.mockResolvedValueOnce(false);
    await client.addKeyToState('edit', resource, { private: true }, undefined, 'POST');
    expect(check).toHaveBeenCalledWith(
      { key: loggedInUser, attributes: { department: 'sales' } },
      'edit',
      { ...resource, attributes: { private: true } },
    );
    expect(client.check('edit', resource, { private: true })).toBe(false);
    await client.loadLocalStateBulk([{ action: 'create', resource: 'document' }]);
    expect(client.check('create', 'document')).toBe(true);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('returns a client error for a missing identity or malformed request', async () => {
    const missing = await fetch(backendUrl);
    expect(missing.status).toBe(400);
    for (const body of ['{', '{}', '{"resourcesAndActions":[]}', '{"resourcesAndActions":[1]}']) {
      const response = await fetch(`${backendUrl}?user=alice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      expect(response.status).toBe(400);
    }
    expect(check).not.toHaveBeenCalled();
  });

  it('returns only a generic message on backend failure', async () => {
    check.mockRejectedValueOnce(new Error('sensitive server data'));
    const response = await fetch(`${backendUrl}?user=alice&action=view&resource=file`);
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('sensitive');
  });
});
