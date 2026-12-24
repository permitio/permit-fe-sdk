import { getBulkPermissionFromBE, getPermissionFromBE } from 'permit-fe-sdk/lib/service';
import { beforeEach, expect, it, vi } from 'vitest';
import axios from 'axios';
import { Permit } from 'permit-fe-sdk';

vi.mock('axios');

const requests = vi.mocked(axios, true);
const options = { loggedInUser: 'alice', backendUrl: '/permissions' };
const read = { action: 'read', resource: 'document' };

beforeEach(() => {
  vi.resetAllMocks();
});

it('keeps the public state writable and resets the current client only', async () => {
  const client = Permit(options);
  const other = Permit({ ...options, loggedInUser: 'bob' });
  requests.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
  await other.addKeyToState('read', 'document');

  client.state = { saved: true };
  expect(client.state).toEqual({ saved: true });
  client.reset();
  expect(client.state).toEqual({});
  expect(other.check('read', 'document', {})).toBe(true);
});

it('uses replacement user attributes for both cached checks and subsequent POSTs', async () => {
  const client = Permit({ ...options, userAttributes: { role: 'admin' } });
  requests.post.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
  await client.addKeyToState('read', 'document', {}, undefined, 'POST');
  expect(client.check('read', 'document', {})).toBe(true);

  client.userAttributes = { role: 'viewer' };
  expect(client.check('read', 'document', {})).toBe(false);
  requests.post.mockResolvedValueOnce({ status: 200, data: { permitted: false } });
  await client.addKeyToState('read', 'document', {}, undefined, 'POST');
  expect(requests.post).toHaveBeenLastCalledWith(
    '/permissions?user=alice',
    expect.objectContaining({ userAttributes: { role: 'viewer' } }),
    expect.anything(),
  );
});

it('waits for the initial load before returning a cached decision to another caller', async () => {
  const client = Permit({ ...options, defaultAnswerIfNotExist: true });
  requests.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [false] } });
  const initial = client.loadLocalStateBulk([read]);
  const concurrent = client.loadLocalState([read]).then(() => client.check('read', 'document', {}));

  await initial;
  expect(await concurrent).toBe(false);
  expect(requests.post).toHaveBeenCalledTimes(1);
  expect(requests.get).not.toHaveBeenCalled();
});

it('propagates the same failed load to concurrent callers and permits a retry', async () => {
  const client = Permit(options);
  requests.post.mockRejectedValueOnce(new Error('offline'));
  await Promise.all([
    expect(client.loadLocalStateBulk([read])).rejects.toThrow('offline'),
    expect(client.loadLocalStateBulk([read])).rejects.toThrow('offline'),
  ]);
  requests.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
  await client.loadLocalState([read]);
  expect(client.check('read', 'document', {})).toBe(true);
});

it('allows another single load after a resource cannot be serialized', async () => {
  const client = Permit(options);
  const attributes: Record<string, unknown> = {};
  attributes['self'] = attributes;
  const invalid = { ...read, resourceAttributes: attributes };
  await expect(client.loadLocalState([invalid])).rejects.toThrow();

  requests.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
  await client.loadLocalState([read]);
  expect(client.check('read', 'document', {})).toBe(true);
});

it.each(['single', 'bulk', 'refresh'])(
  'keeps a newer denial in state and CASL when an older %s allow arrives last',
  async (path) => {
    const client = Permit({ ...options, defaultAnswerIfNotExist: true });
    const { promise: pending, resolve: release } = Promise.withResolvers<void>();
    function start() {
      if (path === 'bulk') {
        requests.post.mockReturnValueOnce(
          pending.then(() => ({ status: 200, data: { permittedList: [true] } })),
        );
        return client.loadLocalStateBulk([read]);
      }
      requests.get.mockReturnValueOnce(
        pending.then(() => ({ status: 200, data: { permitted: true } })),
      );
      return path === 'single'
        ? client.loadLocalState([read])
        : client.addKeyToState('read', 'document');
    }
    const older = start();
    await Promise.resolve();
    requests.get.mockResolvedValueOnce({ status: 200, data: { permitted: false } });
    await client.addKeyToState('read', 'document');
    release();
    await older;

    expect(client.check('read', 'document', {})).toBe(false);
    expect(client.getCaslJson()).toEqual([{ action: 'read', subject: 'document', inverted: true }]);
  },
);

it('keeps literal delimiters in a resource name distinct from resource attributes', async () => {
  const client = Permit(options);
  const resource = 'document;resourceAttributes:{"country":"PL"}';
  requests.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
  await client.addKeyToState('read', resource);
  expect(client.check('read', resource, {})).toBe(true);
  expect(client.check('read', 'document', { country: 'PL' })).toBe(false);
});

it('distinguishes user overrides while preserving three-argument resource checks', async () => {
  const client = Permit(options);
  const editor = { role: 'editor' };
  const viewer = { role: 'viewer' };
  const resourceAttributes = { country: 'PL' };
  requests.post.mockResolvedValueOnce({
    status: 200,
    data: { permittedList: [true, false, true] },
  });
  await client.loadLocalStateBulk([
    { ...read, resourceAttributes, userAttributes: editor },
    { ...read, resourceAttributes, userAttributes: viewer },
    { ...read, resourceAttributes: { country: 'DE' } },
  ]);

  expect(client.check('read', 'document', editor, resourceAttributes)).toBe(true);
  expect(client.check('read', 'document', viewer, resourceAttributes)).toBe(false);
  expect(client.check('read', 'document', editor, { country: 'DE' })).toBe(false);
  expect(client.check('read', 'document', { country: 'DE' })).toBe(true);
  expect(client.check('read', 'document', {})).toBe(false);
});

it('leaves initialization available after empty calls and updates the live rule on refresh', async () => {
  const client = Permit(options);
  await client.loadLocalState([]);
  await client.loadLocalStateBulk([]);
  requests.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
  await client.loadLocalState([read]);
  const rules = client.getCaslJson();
  expect(rules).toEqual([{ action: 'read', subject: 'document', inverted: false }]);
  requests.get.mockResolvedValueOnce({ status: 200, data: { permitted: false } });
  await client.addKeyToState('read', 'document');
  expect(rules).toEqual([{ action: 'read', subject: 'document', inverted: true }]);
  expect(requests.post).not.toHaveBeenCalled();
});

it('keeps JSON attributes named __proto__ in distinct decisions', async () => {
  const client = Permit(options);
  const first = JSON.parse('{"__proto__":{"team":"one"}}');
  const second = JSON.parse('{"__proto__":{"team":"two"}}');
  requests.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true, false] } });
  await client.loadLocalStateBulk([
    { ...read, resourceAttributes: first },
    { ...read, resourceAttributes: second },
  ]);
  expect(client.check('read', 'document', first)).toBe(true);
  expect(client.check('read', 'document', second)).toBe(false);
});

it('encodes user and resource identifiers for both legacy helpers', async () => {
  const url = '/permissions?tenant=one&user=old&user=older';
  const user = 'alice+x&role=admin';
  const action = 'read&enabled';
  const resource = 'doc:one#draft%π';
  requests.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
  requests.post.mockResolvedValueOnce({ status: 200, data: [true] });
  vi.clearAllMocks();
  await getPermissionFromBE(url, user, action, resource, false);
  await getBulkPermissionFromBE(url, user, [{ action, resource }]);
  const getUrl = requests.get.mock.calls[0]?.[0];
  const postUrl = requests.post.mock.calls[0]?.[0];
  if (!getUrl || !postUrl) throw new Error('Expected both requests');
  expect([...new URL(getUrl, 'https://example.test').searchParams]).toEqual([
    ['tenant', 'one'],
    ['user', user],
    ['action', action],
    ['resource', resource],
  ]);
  expect([...new URL(postUrl, 'https://example.test').searchParams]).toEqual([
    ['tenant', 'one'],
    ['user', user],
  ]);
});
