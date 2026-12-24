import { once } from 'node:events';
import { createServer } from 'node:http';
import { Permit } from 'permit-fe-sdk';
import { Permit as ServerPermit } from 'permitio';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '#app';

const decide = vi.fn<(path: string, input: unknown) => unknown>();
const server = createServer();
let backendUrl = '';

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected an HTTP server');
  backendUrl = `http://127.0.0.1:${address.port}/`;
  const permit = new ServerPermit({
    token: 'offline-demo',
    pdp: backendUrl,
    log: { level: 'silent' },
  });
  const app = createApp(permit);
  app.post(['/allowed', '/allowed/bulk'], (req, res) => {
    res.json(decide(req.path, req.body));
  });
  server.on('request', app);
});

beforeEach(() => {
  decide.mockReset();
});

afterAll(async () => {
  server.close();
  await once(server, 'close');
});

function post(body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${backendUrl}?user=alice`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('demo backend', () => {
  it.each(['*', 'file:///tmp', 'https://example.test/app', 'https://one.test,https://two.test'])(
    'rejects invalid CORS origin %s',
    (origin) => {
      const unused = { check: vi.fn(), bulkCheck: vi.fn() };
      expect(() => createApp(unused, origin)).toThrow('DEMO_ORIGIN');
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

  it('preserves keys containing colons on GET and sends attributes only on POST', async () => {
    const loggedInUser = 'user+one@example.test';
    const client = Permit({ backendUrl, loggedInUser, userAttributes: { department: 'sales' } });
    const resource = { type: 'document', key: 'q3:π#draft&final' };
    decide.mockReturnValueOnce({ allow: true }).mockReturnValueOnce({ allow: false });
    await client.addKeyToState('view', resource);
    expect(client.check('view', resource, {})).toBe(true);
    await client.addKeyToState('edit', resource, { private: true }, undefined, 'POST');
    expect(client.check('edit', resource, { private: true })).toBe(false);
    expect(decide.mock.calls).toEqual([
      [
        '/allowed',
        {
          user: { key: loggedInUser },
          action: 'view',
          resource: { ...resource, tenant: 'default' },
          context: {},
        },
      ],
      [
        '/allowed',
        {
          user: { key: loggedInUser, attributes: { department: 'sales' } },
          action: 'edit',
          resource: { ...resource, tenant: 'default', attributes: { private: true } },
          context: {},
        },
      ],
    ]);
  });

  it('round-trips ordered decisions and per-item attributes in one PDP batch', async () => {
    const userAttributes = { department: 'sales' };
    // oxlint-disable-next-line unicorn/no-null -- JSON null must survive both SDKs.
    const resourceAttributes = { published: false, amount: 0, owner: null };
    const client = Permit({
      backendUrl,
      loggedInUser: 'alice',
      userAttributes,
      defaultAnswerIfNotExist: true,
    });
    const resource = { type: 'document', key: 'row:5' };
    decide.mockReturnValueOnce({ allow: [{ allow: true }, { allow: false }] });
    await client.loadLocalStateBulk([
      { action: 'view', resource, userAttributes, resourceAttributes },
      { action: 'create', resource: 'document', userAttributes: { role: 'guest' } },
    ]);
    expect(decide.mock.calls).toEqual([
      [
        '/allowed/bulk',
        [
          {
            user: { key: 'alice', attributes: userAttributes },
            action: 'view',
            resource: { ...resource, tenant: 'default', attributes: resourceAttributes },
            context: {},
          },
          {
            user: { key: 'alice', attributes: { role: 'guest' } },
            action: 'create',
            resource: { type: 'document', tenant: 'default', attributes: {} },
            context: {},
          },
        ],
      ],
    ]);
    expect(client.check('view', resource, resourceAttributes)).toBe(true);
    expect(client.check('create', 'document', { role: 'guest' }, {})).toBe(false);
    expect(client.getCaslJson()).toEqual([
      { action: 'view', subject: 'document:row:5', inverted: false },
      { action: 'create', subject: 'document', inverted: true },
    ]);
  });

  it('keeps one denial in the bulk envelope and uses HTTP 403 for a single denial', async () => {
    const check = { action: 'read', resource: 'file' };
    decide.mockReturnValueOnce({ allow: [{ allow: false }] }).mockReturnValueOnce({ allow: false });
    const batch = await post({ resourcesAndActions: [check] });
    expect(batch.status).toBe(200);
    expect(await batch.json()).toEqual({ permittedList: [false] });
    const single = await post(check);
    expect(single.status).toBe(403);
    expect(await single.json()).toEqual({ permitted: false });
    expect(decide.mock.calls.map(([path]) => path)).toEqual(['/allowed/bulk', '/allowed']);
  });

  it('rejects a missing identity or malformed request before contacting the PDP', async () => {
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
    const check = { action: 'read', resource: 'document' };
    const invalid = await fetch(`${backendUrl}?user=alice&action=read&resource=:key`);
    expect(invalid.status).toBe(400);
    const emptyKey = await post({ ...check, resource: 'document:' });
    expect(emptyKey.status).toBe(400);
    for (const fields of [{ userAttributes: [] }, { resourceAttributes: 1 }, { action: '' }]) {
      const mixed = await post({ resourcesAndActions: [check, { ...check, ...fields }] });
      expect(mixed.status).toBe(400);
    }
    const malformed = await post({ resourcesAndActions: check });
    expect(malformed.status).toBe(400);
    expect(decide).not.toHaveBeenCalled();
  });

  it('rejects oversized JSON before contacting the PDP', async () => {
    const response = await post({
      action: 'read',
      resource: 'document',
      resourceAttributes: { description: 'x'.repeat(110_000) },
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Request body too large.' });
    expect(decide).not.toHaveBeenCalled();
  });

  it.each([
    ['Content-Type', 'application/json; charset=iso-8859-1'],
    ['Content-Encoding', 'unsupported'],
  ])('rejects unsupported %s before contacting the PDP', async (header, value) => {
    const response = await post({ action: 'read', resource: 'document' }, { [header]: value });
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: 'Unsupported request encoding.' });
    expect(decide).not.toHaveBeenCalled();
  });

  it('returns only a generic message on backend failure', async () => {
    decide.mockReturnValueOnce({ allow: 'sensitive server data' });
    const response = await fetch(`${backendUrl}?user=alice&action=view&resource=file`);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Permission check failed.' });
    expect(decide).toHaveBeenCalledOnce();
  });

  it.each([
    ['too few decisions', { allow: [{ allow: true }] }],
    ['invalid decision', { allow: [{ allow: true }, { allow: 'sensitive server data' }] }],
  ])('rejects a batch with %s without disclosing partial decisions', async (_name, reply) => {
    decide.mockReturnValueOnce(reply);
    const check = { action: 'read', resource: 'document' };
    const response = await post({ resourcesAndActions: [check, { ...check, action: 'edit' }] });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'Permission check failed.' });
    expect(decide).toHaveBeenCalledOnce();
  });
});
