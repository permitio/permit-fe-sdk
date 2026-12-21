import axios from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { Permit } from 'permit-fe-sdk';
import {
  generateStateKey,
  getBulkPermissionFromBE,
  getPermissionFromBE,
} from 'permit-fe-sdk/service';

vi.mock('axios');
const http = vi.mocked(axios);
const resource = { type: 'document', key: 'one' };

describe('legacy state keys', () => {
  it.each([
    { subject: 'file', key: 'file' },
    { subject: resource, key: 'document:one' },
  ])('retains the $key format with and without attributes', ({ subject, key }) => {
    Permit({ loggedInUser: 'test', backendUrl: '/check' });
    expect(generateStateKey('read', subject)).toBe(`action:read;resource:${key};userAttributes:{}`);

    Permit({ loggedInUser: 'test', backendUrl: '/check', userAttributes: { role: 'editor' } });
    const attributes = { owner: 'test', team: 'sales' };
    const expected = [
      'action:read',
      `resource:${key}`,
      'userAttributes:{"role":"editor"}',
      'resourceAttributes:{"owner":"test","team":"sales"}',
    ];
    expect(generateStateKey('read', subject, attributes)).toBe(expected.join(';'));
  });
});

describe('legacy permission requests', () => {
  const headers = { 'X-Request-ID': 'demo' };
  const config = { withCredentials: true, timeout: 5000 };

  it.each([
    { headers: undefined, config: undefined },
    { headers, config: undefined },
    { headers: undefined, config },
    { headers, config },
  ])('forwards request options %j', async (options) => {
    const expected = { ...options.config, headers: options.headers ?? {} };
    http.get.mockResolvedValueOnce({ data: { permitted: true } });
    const allowed = await getPermissionFromBE(
      '/check',
      'user+name',
      'read',
      resource,
      false,
      options.headers,
      options.config,
    );
    expect(http.get).toHaveBeenCalledWith(
      '/check?user=user%2Bname&action=read&resource=document%3Aone',
      expected,
    );
    expect(allowed).toBe(true);

    const checks = [
      { action: 'read', resource, resourceAttributes: { owner: 'test' } },
      { action: 'write', resource: 'document' },
    ];
    http.post.mockResolvedValueOnce({ data: [true, false] });
    const results = await getBulkPermissionFromBE(
      '/check',
      'user+name',
      checks,
      options.headers,
      options.config,
    );
    expect(http.post).toHaveBeenCalledWith(
      '/check?user=user%2Bname',
      {
        resourcesAndActions: [
          { action: 'read', resource: 'document:one', resourceAttributes: { owner: 'test' } },
          { action: 'write', resource: 'document', resourceAttributes: {} },
        ],
      },
      expected,
    );
    expect(results).toEqual([true, false]);
  });

  it('encodes string resources and honors the fallback after a network error', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    http.get.mockRejectedValueOnce(new Error('Network error'));
    const allowed = await getPermissionFromBE('/check', 'user', 'read', 'file#one', true);
    expect(http.get).toHaveBeenCalledWith('/check?user=user&action=read&resource=file%23one', {
      headers: {},
    });
    expect(log).toHaveBeenCalledOnce();
    expect(allowed).toBe(true);
  });
});
