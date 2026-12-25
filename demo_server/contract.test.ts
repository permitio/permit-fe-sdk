import { once } from 'node:events';
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { inspect } from 'node:util';
import { Permit } from 'permit-fe-sdk';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

const loggedInUser = 'user+one&two';
const resource = { type: 'ticket', key: 'row:5#π' };
const read = { action: 'read', resource };
const userAttributes = { team: 'sales' };
// oxlint-disable-next-line unicorn/no-null -- Explicit JSON null must survive serialization.
const resourceAttributes = { free: false, price: 0, seat: null };
const path = '/permissions?tenant=studio&user=user%2Bone%26two';

async function backend(status: number, reply: object) {
  const requests: unknown[] = [];
  const server = createServer(async (req, res) => {
    const body = await text(req);
    requests.push({
      method: req.method,
      url: req.url,
      requestId: req.headers['x-request-id'],
      body: body && JSON.parse(body),
    });
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(reply));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(async () => {
    server.close();
    await once(server, 'close');
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected an HTTP server');
  const backendUrl = `http://127.0.0.1:${address.port}/permissions?tenant=studio&user=old#anchor`;
  return { requests, backendUrl };
}

describe('customer backend contract', () => {
  it('encodes GET parameters once and sends attributes only in POST bodies', async () => {
    const { requests, backendUrl } = await backend(200, { permitted: true });
    const client = Permit({
      loggedInUser,
      backendUrl,
      userAttributes,
      axiosConfig: { headers: { 'X-Request-ID': 'test' } },
    });
    await client.addKeyToState('read & edit', resource, resourceAttributes);
    await client.loadLocalState([{ ...read, resourceAttributes }], 'POST');
    expect(requests).toStrictEqual([
      {
        method: 'GET',
        url: `${path}&action=read+%26+edit&resource=ticket%3Arow%3A5%23%CF%80`,
        requestId: 'test',
        body: '',
      },
      {
        method: 'POST',
        url: path,
        requestId: 'test',
        body: { action: 'read', resource: 'ticket:row:5#π', userAttributes, resourceAttributes },
      },
    ]);
    expect(client.check('read', resource, resourceAttributes)).toBe(true);
  });

  it('keeps bulk order and exposes response metadata to the caller’s transform', async () => {
    const authz = [{ reason: 'owner' }, { reason: 'viewer' }];
    const { requests, backendUrl } = await backend(200, { permittedList: [true, false], authz });
    const override = { team: 'engineering' };
    const traces: unknown[] = [];
    const client = Permit({
      loggedInUser,
      backendUrl,
      userAttributes,
      axiosConfig: {
        withCredentials: true,
        headers: { 'X-Request-ID': 'bulk' },
        transformResponse(raw: string) {
          const data: { authz: unknown } = JSON.parse(raw);
          traces.push({ authz: data.authz, credentials: this.withCredentials });
          return data;
        },
      },
    });
    await client.loadLocalStateBulk([
      { ...read, resourceAttributes },
      { action: 'edit', resource: 'ticket', userAttributes: override },
    ]);
    expect(requests).toStrictEqual([
      {
        method: 'POST',
        url: path,
        requestId: 'bulk',
        body: {
          resourcesAndActions: [
            { action: 'read', resource: 'ticket:row:5#π', userAttributes, resourceAttributes },
            {
              action: 'edit',
              resource: 'ticket',
              userAttributes: override,
              resourceAttributes: {},
            },
          ],
        },
      },
    ]);
    expect(traces).toEqual([{ authz, credentials: true }]);
    expect(client.check('read', resource, resourceAttributes)).toBe(true);
    expect(client.check('edit', 'ticket', {}, override)).toBe(false);
    expect(client.getCaslJson()).toEqual([
      { action: 'read', subject: 'ticket:row:5#π', inverted: false },
      { action: 'edit', subject: 'ticket', inverted: true },
    ]);
  });

  it.each([403, 500])('denies HTTP %i even if Axios accepts the response', async (status) => {
    const { requests, backendUrl } = await backend(status, {
      permitted: true,
      permittedList: [true],
    });
    const client = Permit({
      loggedInUser,
      backendUrl,
      defaultAnswerIfNotExist: true,
      axiosConfig: { validateStatus: () => true },
    });
    await client.addKeyToState('read', resource);
    expect.soft(client.check('read', resource)).toBe(false);
    expect(client.check('missing', resource)).toBe(true);
    await expect(client.loadLocalStateBulk([read])).rejects.toMatchObject({ response: { status } });
    expect(requests).toHaveLength(2);
    expect(client.check('read', resource)).toBe(false);
  });

  it('uses the configured fallback for local misses only', async () => {
    const { requests, backendUrl } = await backend(500, { error: 'private-backend-detail' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = Permit({ loggedInUser, backendUrl, defaultAnswerIfNotExist: true });
    expect(client.check('read', resource)).toBe(true);
    await client.addKeyToState('read', resource);
    expect(client.check('read', resource)).toBe(false);
    expect(requests).toHaveLength(1);
    expect(inspect(log.mock.calls)).not.toContain('private-');
  });

  it('retains the HTTP status without disclosing credentials or the error body', async () => {
    const { requests, backendUrl } = await backend(500, { error: 'private-backend-detail' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = Permit({
      loggedInUser,
      backendUrl,
      axiosConfig: { headers: { Authorization: 'private-request-header' } },
    });
    const failure = await client.loadLocalStateBulk([read]).catch((error: unknown) => error);
    expect(failure).toMatchObject({ response: { status: 500 } });
    const diagnostic = inspect([failure, log.mock.calls], { depth: 6 });
    expect(diagnostic.includes('private-')).toBe(false);
    expect(JSON.stringify(failure).includes('private-')).toBe(false);
    expect(requests).toHaveLength(1);
  });
});
