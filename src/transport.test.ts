import { describe, expect, it, vi } from 'vitest';
import axios, { type AxiosRequestConfig } from 'axios';
import { Permit } from 'permit-fe-sdk';
import { getBulkPermissionFromBE, getPermissionFromBE } from 'permit-fe-sdk/lib/service';
import { requestConfig, requestUrl } from '#transport';

const backendUrl = '/check?tenant=one&user=old&action=old&resource=old';
const loggedInUser = 'alice+ops';
const read = { action: 'read', resource: 'document:one' };

function responseConfig(status: number, data: unknown): AxiosRequestConfig {
  return {
    validateStatus: () => true,
    adapter: (config) => Promise.resolve({ config, data, status, headers: {}, statusText: '' }),
  };
}

describe('permission query parameters', () => {
  const fields = { user: 'bob', action: 'write', resource: 'other', locale: 'en' };

  it.each([fields, new URLSearchParams(fields)])(
    'reserves the SDK fields when Axios serializes additional parameters %#',
    (params) => {
      const headers = { 'X-Session': 'current' };
      const config = requestConfig(headers, { params, headers: { 'X-Session': 'old' } });
      expect(config.headers).toEqual(headers);
      for (const check of [read, undefined]) {
        const url = requestUrl(backendUrl, loggedInUser, check);
        const uri = axios.getUri({ ...config, url });
        const query = new URL(uri, 'https://example.test').searchParams;
        expect(query.getAll('user')).toEqual([loggedInUser]);
        expect(query.getAll('action')).toEqual(check ? [read.action] : []);
        expect(query.getAll('resource')).toEqual(check ? [read.resource] : []);
        expect(query.getAll('tenant')).toEqual(['one']);
        expect(query.getAll('locale')).toEqual(['en']);
      }
      expect(new URLSearchParams(params).get('user')).toBe('bob');
    },
  );
});

describe('permission responses', () => {
  it.each([199, 300, 403, 500])('denies HTTP %i even with an allow body', async (status) => {
    const config = responseConfig(status, { permitted: true, permittedList: [true] });
    const client = Permit({
      loggedInUser,
      backendUrl,
      axiosConfig: config,
      defaultAnswerIfNotExist: true,
    });
    await client.addKeyToState('read', 'file');
    await client.addKeyToState('write', 'file', {}, {}, 'POST');
    expect(client.check('read', 'file', {})).toBe(false);
    expect(client.check('write', 'file', {})).toBe(false);
    await expect(client.loadLocalStateBulk([read])).rejects.toThrow(`HTTP ${status}`);
    await expect(
      getPermissionFromBE(backendUrl, loggedInUser, 'read', 'file', true, undefined, config),
    ).resolves.toBe(false);
    await expect(
      getBulkPermissionFromBE(
        backendUrl,
        loggedInUser,
        [read],
        undefined,
        responseConfig(status, [true]),
      ),
    ).rejects.toThrow(`HTTP ${status}`);
  });

  it('rejects missing decisions without caching part of a bulk response', async () => {
    const decisions: boolean[] = [];
    decisions[1] = true;
    const checks = [read, { ...read, action: 'write' }];
    const client = Permit({
      loggedInUser,
      backendUrl,
      axiosConfig: responseConfig(200, { permittedList: decisions }),
    });
    await expect(client.loadLocalStateBulk(checks)).rejects.toThrow(TypeError);
    expect(client.state).toEqual({});
    expect(client.getCaslJson()).toEqual([]);
    const config = responseConfig(200, decisions);
    await expect(
      getBulkPermissionFromBE(backendUrl, loggedInUser, checks, undefined, config),
    ).rejects.toThrow(TypeError);
  });

  it('denies malformed legacy decisions and keeps the raw bulk response format', async () => {
    const config = responseConfig(200, { permitted: 'false' });
    await expect(
      getPermissionFromBE(backendUrl, loggedInUser, 'read', 'file', true, undefined, config),
    ).resolves.toBe(false);
    const body = { permittedList: [true], authz: { reason: 'owner' } };
    await expect(
      getBulkPermissionFromBE(
        backendUrl,
        loggedInUser,
        [read],
        undefined,
        responseConfig(200, body),
      ),
    ).resolves.toEqual(body);
    const bulk = responseConfig(201, [true, false]);
    await expect(
      getBulkPermissionFromBE(backendUrl, loggedInUser, [read], undefined, bulk),
    ).resolves.toEqual([true, false]);
  });

  it('uses the legacy fallback for a network failure without logging credentials', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const config: AxiosRequestConfig = {
      adapter: () => Promise.reject(new Error('sensitive token')),
    };
    try {
      await expect(
        getPermissionFromBE(backendUrl, loggedInUser, 'read', 'file', true, undefined, config),
      ).resolves.toBe(true);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Permission request failed'));
      expect(log).toHaveBeenCalledWith(expect.not.stringContaining('sensitive token'));
    } finally {
      log.mockRestore();
    }
  });
});
