import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import { Permit, permitCaslState, permitState } from 'permit-fe-sdk';

vi.mock('axios');
const mockedAxios = vi.mocked(axios, true);

describe('Permit Factory - POST Method Support', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('loadLocalState with POST method', () => {
    it('should send POST request with userAttributes and resourceAttributes in body', async () => {
      mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permitted: true } });

      const permit = Permit({
        loggedInUser: 'user1',
        backendUrl: 'http://example.com',
      });

      permit.reset();
      await permit.loadLocalState(
        [
          {
            action: 'read',
            resource: 'file',
            userAttributes: { department: 'Engineering' },
            resourceAttributes: { country: 'PL' },
          },
        ],
        'POST',
      );

      expect(mockedAxios.post).toHaveBeenCalledWith(
        'http://example.com?user=user1',
        {
          action: 'read',
          resource: 'file',
          userAttributes: { department: 'Engineering' },
          resourceAttributes: { country: 'PL' },
        },
        { headers: {} },
      );
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('should handle 403 error and return false', async () => {
      mockedAxios.post.mockRejectedValueOnce({ response: { status: 403 } });

      const permit = Permit({
        defaultAnswerIfNotExist: true,
        loggedInUser: 'user1',
        backendUrl: 'http://example.com',
      });

      permit.reset();
      await permit.loadLocalState([{ action: 'read', resource: 'file' }], 'POST');

      expect(permit.check('read', 'file', {})).toBe(false);
    });

    it('should handle other errors and return default permission', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockedAxios.post.mockRejectedValueOnce({ response: { status: 500 } });

      const permit = Permit({
        loggedInUser: 'user1',
        backendUrl: 'http://example.com',
        defaultAnswerIfNotExist: true,
      });

      permit.reset();
      await permit.loadLocalState([{ action: 'read', resource: 'file' }], 'POST');

      expect(permit.check('read', 'file', {})).toBe(true);
      consoleSpy.mockRestore();
    });
  });

  describe('addKeyToState with POST method', () => {
    it('should send POST request with userAttributes and resourceAttributes in body', async () => {
      mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permitted: true } });

      const permit = Permit({
        loggedInUser: 'user1',
        backendUrl: 'http://example.com',
        userAttributes: { department: 'Engineering' },
      });

      permit.reset();
      await permit.addKeyToState(
        'read',
        'file',
        { country: 'PL' },
        { department: 'Engineering' },
        'POST',
      );

      expect(mockedAxios.post).toHaveBeenCalledWith(
        'http://example.com?user=user1',
        {
          action: 'read',
          resource: 'file',
          userAttributes: { department: 'Engineering' },
          resourceAttributes: { country: 'PL' },
        },
        { headers: {} },
      );
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });
  });
});

describe('Permission sessions', () => {
  const alice = { loggedInUser: 'alice', backendUrl: '/permissions' };
  const read = { action: 'read', resource: 'document' };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads each user separately and keeps the latest global client when another resets', async () => {
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [false] } });
    const first = Permit(alice);
    await first.loadLocalStateBulk([read]);
    const second = Permit({ ...alice, loggedInUser: 'bob' });
    expect(second.check('read', 'document', {})).toBe(false);
    await second.loadLocalStateBulk([read]);
    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    expect(first.check('read', 'document', {})).toBe(true);
    expect(second.check('read', 'document', {})).toBe(false);
    expect(permitState).toBe(second);
    first.reset();
    expect(first.check('read', 'document', {})).toBe(false);
    expect(first.state).toEqual({});
    expect(first.getCaslJson()).toEqual([]);
    expect(second.getCaslJson()).toEqual([{ action: 'read', subject: 'document', inverted: true }]);
    expect(permitCaslState).toBe(second.getCaslJson());
  });

  it('keeps the first request bound to its client during a switch', async () => {
    const client = Permit({ ...alice, userAttributes: { department: 'support' } });
    mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
    const pending = client.loadLocalState([read]);
    const other = Permit({ ...alice, loggedInUser: 'bob' });
    await pending;
    expect(client.check('read', 'document', {})).toBe(true);
    expect(other.check('read', 'document', {})).toBe(false);
    expect(other.getCaslJson()).toEqual([]);
    expect(permitCaslState).toEqual([]);
  });

  it.each(['single', 'bulk', 'refresh'])(
    'discards pending %s decisions after reset',
    async (path) => {
      const client = Permit(alice);
      if (path === 'bulk') {
        mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
      } else {
        mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
      }
      function start() {
        if (path === 'refresh') return client.addKeyToState('read', 'document');
        if (path === 'bulk') return client.loadLocalStateBulk([read]);
        return client.loadLocalState([read, read]);
      }
      const pending = start();
      client.reset();
      await pending;
      expect(client.check('read', 'document', {})).toBe(false);
      expect(client.getCaslJson()).toEqual([]);
      expect(permitCaslState).toBe(client.getCaslJson());
      expect(mockedAxios.get).toHaveBeenCalledTimes(path === 'bulk' ? 0 : 1);
    },
  );

  it('allows a retry after a failed bulk load, then skips repeated loads', async () => {
    const client = Permit(alice);
    mockedAxios.post.mockRejectedValueOnce(new Error('offline'));
    await expect(client.loadLocalStateBulk([read])).rejects.toThrow('offline');
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
    await client.loadLocalStateBulk([read]);
    await client.loadLocalState([read]);
    expect(client.check('read', 'document', {})).toBe(true);
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
  });

  it('encodes identifiers and keeps the existing query and 1.x header precedence', async () => {
    const user = 'alice+ops@example.com&action=edit#θ';
    const action = 'read&role=admin';
    const resource = 'document:Q1#final+%/π';
    const client = Permit({
      loggedInUser: user,
      backendUrl: '/permissions?tenant=one&user=stale#fragment',
      customRequestHeaders: { 'X-Test': 'active' },
      axiosConfig: { headers: { 'X-Test': 'ignored' }, withCredentials: true },
    });
    mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permitted: false } });
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
    await client.addKeyToState(action, resource);
    await client.addKeyToState(action, resource, {}, {}, 'POST');
    await client.loadLocalStateBulk([read]);
    const config = { headers: { 'X-Test': 'active' }, withCredentials: true };
    const [getUrl, getConfig] = mockedAxios.get.mock.calls[0] ?? [];
    if (!getUrl) throw new Error('Missing GET request');
    expect(getConfig).toEqual(config);
    const query = new URL(getUrl, 'https://example.test').searchParams;
    expect([...query]).toEqual([
      ['tenant', 'one'],
      ['user', user],
      ['action', action],
      ['resource', resource],
    ]);
    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
    for (const [url, , options] of mockedAxios.post.mock.calls) {
      const params = new URL(url, 'https://example.test').searchParams;
      expect([...params]).toEqual([
        ['tenant', 'one'],
        ['user', user],
      ]);
      expect(options).toEqual(config);
    }
  });
});

it.each(['backendUrl', 'loggedInUser'])('requires a nonempty %s', (field) => {
  expect(() => Permit({ loggedInUser: 'alice', backendUrl: '/check', [field]: '' })).toThrow(field);
});
