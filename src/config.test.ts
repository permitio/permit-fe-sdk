import axios, { type AxiosAdapter } from 'axios';
import { Permit } from 'permit-fe-sdk';
import { describe, expect, it, vi } from 'vitest';

const alice = { loggedInUser: 'alice', backendUrl: '/check' };
const read = { action: 'read', resource: 'ticket' };

describe('client request configuration', () => {
  it.each(['record', 'URLSearchParams'])(
    'keeps SDK parameters authoritative without mutating the caller’s %s',
    async (kind) => {
      const fields = { user: 'old', action: 'edit', resource: 'other', tenant: 'one' };
      const params = kind === 'record' ? fields : new URLSearchParams(fields);
      const requests: string[] = [];
      const adapter: AxiosAdapter = (config) => {
        requests.push(axios.getUri(config));
        const data = { permitted: true, permittedList: [true] };
        return Promise.resolve({ data, status: 200, statusText: 'OK', headers: {}, config });
      };
      const client = Permit({
        ...alice,
        backendUrl: '/check?action=old&resource=old',
        axiosConfig: { params, adapter },
      });
      expect(Object.fromEntries(new URLSearchParams(params))).toEqual({
        user: 'old',
        action: 'edit',
        resource: 'other',
        tenant: 'one',
      });
      if (params instanceof URLSearchParams) params.set('tenant', 'two');
      else params.tenant = 'two';

      await client.addKeyToState('read', 'ticket');
      await client.addKeyToState('read', 'ticket', {}, {}, 'POST');
      await client.loadLocalStateBulk([read]);
      expect(requests).toEqual([
        '/check?action=read&resource=ticket&user=alice&tenant=one',
        '/check?user=alice&tenant=one',
        '/check?user=alice&tenant=one',
      ]);
    },
  );

  it('retains custom parameter types for caller-provided serializers', async () => {
    const params = new Map([['lang', 'fr']]);
    const requests: string[] = [];
    const adapter: AxiosAdapter = (config) => {
      requests.push(axios.getUri(config));
      return Promise.resolve({
        config,
        data: { permitted: true },
        status: 200,
        statusText: 'OK',
        headers: {},
      });
    };
    const client = Permit({
      ...alice,
      axiosConfig: {
        adapter,
        params,
        paramsSerializer: (values) => (values instanceof Map ? `lang=${values.get('lang')}` : ''),
      },
    });
    await client.loadLocalState([read]);
    expect(requests).toEqual(['/check?user=alice&action=read&resource=ticket&lang=fr']);
    expect(client.check('read', 'ticket')).toBe(true);
  });

  it('keeps queued requests on the original session when options are reused', async () => {
    const requests: unknown[] = [];
    const adapter: AxiosAdapter = (config) => {
      requests.push([config.headers.get('Authorization'), config.timeout]);
      const data = { permitted: true, authz: { reason: 'owner' } };
      return Promise.resolve({ data, status: 200, statusText: 'OK', headers: {}, config });
    };
    const transformResponse = vi.fn((data: unknown) => data);
    const axiosConfig = {
      adapter,
      transformResponse,
      headers: { Authorization: 'alice' },
      timeout: 5000,
    };
    const first = Permit({ ...alice, axiosConfig });
    const pending = first.loadLocalState([read, { ...read, action: 'edit' }]);
    axiosConfig.headers.Authorization = 'bob';
    axiosConfig.timeout = 1000;
    const second = Permit({ ...alice, loggedInUser: 'bob', axiosConfig });
    await pending;
    await second.loadLocalState([read]);

    expect(requests).toEqual([
      ['alice', 5000],
      ['alice', 5000],
      ['bob', 1000],
    ]);
    expect(transformResponse).toHaveBeenCalledTimes(3);
    expect(first.check('edit', 'ticket')).toBe(true);
  });

  it('redacts a synchronous bulk request error and denies the requested checks', async () => {
    vi.spyOn(axios, 'post').mockImplementationOnce(() => {
      throw Object.assign(new Error('private message'), {
        config: { headers: { Authorization: 'private header' } },
        response: { status: 503, data: 'private response' },
      });
    });
    const client = Permit({ ...alice, defaultAnswerIfNotExist: true });
    const failure = await client.loadLocalStateBulk([read]).catch((error: unknown) => error);

    expect(failure).toMatchObject({
      message: 'Bulk permission request failed with HTTP 503.',
      response: { status: 503 },
    });
    expect(JSON.stringify(failure)).not.toContain('private');
    expect(client.check('read', 'ticket')).toBe(false);
    expect(client.check('edit', 'ticket')).toBe(true);
  });
});
