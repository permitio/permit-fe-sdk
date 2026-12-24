import axios from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { Permit, permitCaslState, permitState } from 'permit-fe-sdk';

vi.mock(import('axios'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    default: Object.assign(vi.fn(), original.default, { get: vi.fn(), post: vi.fn() }),
  };
});
const mockedAxios = vi.mocked(axios);

describe('Permit Factory - POST Method Support', () => {
  describe('loadLocalState with POST method', () => {
    it('should send POST request with userAttributes and resourceAttributes in body', async () => {
      mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permitted: true } });

      const permit = Permit({
        loggedInUser: 'user1',
        backendUrl: 'http://example.com',
      });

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
        {},
      );
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });

    it('should handle 403 error and return false', async () => {
      mockedAxios.post.mockRejectedValueOnce({ response: { status: 403 } });

      const permit = Permit({
        loggedInUser: 'user1',
        backendUrl: 'http://example.com',
      });

      await permit.loadLocalState([{ action: 'read', resource: 'file' }], 'POST');

      expect(permit.check('read', 'file', {})).toBe(false);
    });

    it('denies failed checks even when the local default is true', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockedAxios.post.mockRejectedValueOnce({ response: { status: 500 } });

      const permit = Permit({
        loggedInUser: 'user1',
        backendUrl: 'http://example.com',
        defaultAnswerIfNotExist: true,
      });

      await permit.loadLocalState([{ action: 'read', resource: 'file' }], 'POST');

      expect(permit.check('read', 'file', {})).toBe(false);
      expect(permit.check('edit', 'file')).toBe(true);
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
        {},
      );
      expect(mockedAxios.get).not.toHaveBeenCalled();
    });
  });
});

const read = { action: 'read', resource: 'document' };
const alice = { loggedInUser: 'alice', backendUrl: '/check' };

describe('permission state', () => {
  it('isolates users, even when the first user has not logged out', async () => {
    mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [false] } });
    const first = Permit(alice);
    await first.loadLocalState([read]);
    const second = Permit({ ...alice, loggedInUser: 'bob' });
    expect(second.check('read', 'document')).toBe(false);
    await second.loadLocalStateBulk([read]);
    expect(mockedAxios.post).toHaveBeenCalledOnce();
    expect(first.check('read', 'document')).toBe(true);
    expect(second.check('read', 'document')).toBe(false);
    expect(first.getCaslJson()).toEqual([{ action: 'read', subject: 'document', inverted: false }]);
    expect(permitState).toBe(second);
    expect(permitCaslState).toEqual([{ action: 'read', subject: 'document', inverted: true }]);
    first.reset();
    expect(first.check('read', 'document')).toBe(false);
    expect(first.state).toEqual({});
    expect(first.getCaslJson()).toEqual([]);
    expect(second.getCaslJson()).toHaveLength(1);
  });

  it('does not restore an in-flight decision after reset', async () => {
    mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
    const client = Permit(alice);
    const pending = client.loadLocalState([read, read]);
    client.reset();
    await pending;
    expect(client.check('read', 'document')).toBe(false);
    expect(client.getCaslJson()).toEqual([]);
  });

  it('keeps attribute overrides and resource keys separate', async () => {
    const editor = { role: 'editor', department: 'engineering' };
    const client = Permit({ ...alice, userAttributes: { role: 'viewer' } });
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true, true] } });
    await client.loadLocalStateBulk([
      { ...read, resource: { type: 'document', key: 'one' }, userAttributes: editor },
      { ...read, resourceAttributes: { country: 'PL', private: true } },
    ]);
    expect(client.check('read', 'document:one')).toBe(false);
    expect(
      client.check(
        'read',
        'document:one',
        {},
        {
          department: 'engineering',
          role: 'editor',
        },
      ),
    ).toBe(true);
    expect(client.check('read', 'document', { private: true, country: 'PL' })).toBe(true);
    expect(client.check('read', 'document')).toBe(false);
    expect(client.getCaslJson()[0]?.subject).toBe('document:one');
    expect(mockedAxios.post).toHaveBeenCalledWith(
      '/check?user=alice',
      {
        resourcesAndActions: [
          { ...read, resource: 'document:one', userAttributes: editor, resourceAttributes: {} },
          {
            ...read,
            resourceAttributes: { country: 'PL', private: true },
            userAttributes: { role: 'viewer' },
          },
        ],
      },
      {},
    );
  });

  it('skips empty loads and discards results from stale bulk requests', async () => {
    const client = Permit(alice);
    await client.loadLocalState([]);
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
    const pending = client.loadLocalStateBulk([read]);
    client.reset();
    await pending;
    expect(mockedAxios.post).toHaveBeenCalledOnce();
    expect(client.check('read', 'document')).toBe(false);
    expect(client.getCaslJson()).toEqual([]);
  });

  it('ignores stale failures after reset and lets a new load finish', async () => {
    const client = Permit(alice);
    mockedAxios.post.mockRejectedValueOnce(new Error('Network error'));
    const pending = client.loadLocalStateBulk([read]);
    client.reset();
    mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
    await client.loadLocalState([read]);
    await expect(pending).rejects.toThrow('Bulk permission request failed');
    await client.loadLocalState([read]);
    expect(mockedAxios.get).toHaveBeenCalledOnce();
    expect(client.check('read', 'document')).toBe(true);
  });

  it('retries failed bulk loads without applying partial answers', async () => {
    const client = Permit(alice);
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
    await expect(client.loadLocalStateBulk([read, read])).rejects.toThrow();
    expect(client.check('read', 'document')).toBe(false);
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
    await client.loadLocalStateBulk([read]);
    await client.loadLocalState([read]);
    await client.loadLocalStateBulk([read]);
    expect(client.check('read', 'document')).toBe(true);
    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockedAxios.post).toHaveBeenCalledTimes(2);
  });
});

describe('request parameters', () => {
  const loggedInUser = 'alice+ops@example.test&action=delete#α';
  const action = 'read&role=admin';
  const resource = 'document:q3#draft%2F+π';
  const backendUrl = '/check?tenant=t&user=stale#anchor';

  it('round-trips special characters once and keeps pre-existing query parameters', async () => {
    mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
    const client = Permit({ loggedInUser, backendUrl });
    await client.addKeyToState(action, resource);
    const [url] = mockedAxios.get.mock.calls[0] ?? [];
    const query = new URLSearchParams({ user: loggedInUser, action, resource });
    expect(url).toBe(`/check?tenant=t&${query}#anchor`);
    expect(client.check(action, resource)).toBe(true);
  });

  it('encodes the user on POST and bulk requests', async () => {
    const client = Permit({ loggedInUser, backendUrl });
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permitted: false } });
    mockedAxios.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
    await client.addKeyToState(action, resource, {}, {}, 'POST');
    await client.loadLocalStateBulk([read]);
    const query = new URLSearchParams({ user: loggedInUser });
    const url = `/check?tenant=t&${query}#anchor`;
    expect(mockedAxios.post.mock.calls.map(([target]) => target)).toEqual([url, url]);
  });

  it('denies malformed data without logging sensitive errors', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = Permit({ ...alice, defaultAnswerIfNotExist: true });
    mockedAxios.get.mockRejectedValueOnce({ response: { status: 403 } });
    await client.addKeyToState('read', 'document');
    expect(client.check('read', 'document')).toBe(false);
    mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: 'false' } });
    await client.addKeyToState('write', 'document');
    expect(client.check('write', 'document')).toBe(false);
    mockedAxios.get.mockRejectedValueOnce(new Error('sensitive headers'));
    await client.addKeyToState('list', 'document');
    expect(client.check('list', 'document')).toBe(false);
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain('sensitive headers');
  });

  it('forwards axiosConfig.headers and other request options', async () => {
    mockedAxios.get.mockResolvedValueOnce({ status: 200, data: { permitted: true } });
    const client = Permit({
      ...alice,
      axiosConfig: { headers: { 'X-Request-ID': 'test' }, timeout: 5000 },
    });
    await client.loadLocalState([read]);
    expect(mockedAxios.get).toHaveBeenCalledWith(
      '/check?user=alice&action=read&resource=document',
      {
        headers: { 'X-Request-ID': 'test' },
        timeout: 5000,
      },
    );
  });

  it('requires a user and a backend URL', () => {
    expect(() => Permit({ ...alice, loggedInUser: '' })).toThrow('loggedInUser');
    expect(() => Permit({ ...alice, backendUrl: '' })).toThrow('backendUrl');
  });
});
