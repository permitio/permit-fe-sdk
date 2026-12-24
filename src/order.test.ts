import axios from 'axios';
import { Permit } from 'permit-fe-sdk';
import { describe, expect, it, vi } from 'vitest';

vi.mock(import('axios'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    default: Object.assign(vi.fn(), original.default, { get: vi.fn(), post: vi.fn() }),
  };
});
const http = vi.mocked(axios);
const options = { backendUrl: '/permissions', loggedInUser: 'alice' };
const read = { action: 'read', resource: 'ticket' };
const edit = { action: 'edit', resource: 'ticket' };
const allow = { status: 200, data: { permitted: true } };

describe('permission snapshots', () => {
  it.each(['single', 'bulk'])('denies siblings and retries an invalid %s load', async (mode) => {
    const client = Permit({ ...options, defaultAnswerIfNotExist: true });
    const load = mode === 'bulk' ? client.loadLocalStateBulk : client.loadLocalState;
    http.get.mockResolvedValueOnce(allow);
    await client.addKeyToState('read', 'ticket');

    const invalid = { action: 'delete', resource: 'ticket', resourceAttributes: { id: 1n } };
    await expect(load([read, invalid, edit])).rejects.toThrow('JSON serializable');
    expect(http.get).toHaveBeenCalledOnce();
    expect(http.post).not.toHaveBeenCalled();
    expect(client.check('read', 'ticket')).toBe(false);
    expect(client.check('delete', 'ticket', invalid.resourceAttributes)).toBe(false);
    expect(client.check('edit', 'ticket')).toBe(false);
    expect(client.check('other', 'ticket')).toBe(true);
    expect(client.getCaslJson().map((rule) => rule.inverted)).toEqual([true, true]);

    if (mode === 'bulk') {
      http.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true] } });
    } else {
      http.get.mockResolvedValueOnce(allow);
    }
    await load([read]);
    expect(client.check('read', 'ticket')).toBe(true);
  });

  it('keeps private serialization errors out of rejections', async () => {
    const client = Permit(options);
    const attributes = {
      toJSON() {
        throw new Error('private attribute value');
      },
    };
    await expect(client.addKeyToState('read', 'ticket', attributes)).rejects.toEqual(
      new TypeError('Permission checks must be JSON serializable.'),
    );
    expect(http.get).not.toHaveBeenCalled();
  });

  it('uses the JSON values of boxed primitives for requests and lookups', async () => {
    const client = Permit(options);
    http.post.mockResolvedValueOnce(allow);
    const boxed = { tier: new Object(1), active: new Object(false), group: new Object('team') };
    const values = { tier: 1, active: false, group: 'team' };
    await client.addKeyToState('read', 'ticket', boxed, {}, 'POST');
    expect(http.post).toHaveBeenCalledWith(
      '/permissions?user=alice',
      { ...read, resourceAttributes: values, userAttributes: {} },
      {},
    );
    expect(client.check('read', 'ticket', values)).toBe(true);
    expect(client.check('read', 'ticket', { ...values, tier: 2 })).toBe(false);
  });
});

describe('initialization and refresh order', () => {
  it('shares a pending failure with an overlapping empty load', async () => {
    const client = Permit(options);
    http.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [] } });
    const first = client.loadLocalStateBulk([read]);
    const empty = client.loadLocalState([]);
    const results = await Promise.allSettled([first, empty]);
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    expect(http.post).toHaveBeenCalledOnce();
  });

  it('honors a reset inside a synchronous request hook', async () => {
    const client = Permit(options);
    http.get.mockImplementationOnce(() => {
      client.reset();
      return Promise.resolve(allow);
    });
    await client.loadLocalState([read]);
    http.get.mockResolvedValueOnce(allow);
    await client.loadLocalState([edit]);
    expect(client.check('read', 'ticket')).toBe(false);
    expect(client.check('edit', 'ticket')).toBe(true);
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('discards queued checks when a serializer resets the session', async () => {
    const client = Permit(options);
    const attributes = {
      toJSON() {
        client.reset();
        return {};
      },
    };
    await client.loadLocalStateBulk([read, { ...edit, resourceAttributes: attributes }]);
    expect(http.post).not.toHaveBeenCalled();
    expect(client.getCaslJson()).toEqual([]);
    http.get.mockResolvedValueOnce(allow);
    await client.loadLocalState([edit]);
    expect(client.check('edit', 'ticket')).toBe(true);
  });

  it('refreshes the intended CASL rule after a caller reorders the live array', async () => {
    const client = Permit(options);
    http.post.mockResolvedValueOnce({ status: 200, data: { permittedList: [true, true] } });
    await client.loadLocalStateBulk([read, edit]);
    const rules = client.getCaslJson();
    rules.reverse();
    http.get.mockResolvedValueOnce({ status: 200, data: { permitted: false } });
    await client.addKeyToState('read', 'ticket');
    expect(rules).toEqual([
      { action: 'edit', subject: 'ticket', inverted: false },
      { action: 'read', subject: 'ticket', inverted: true },
    ]);
  });
});
