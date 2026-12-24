import type { AxiosAdapter } from 'axios';
import { Permit } from 'permit-fe-sdk';
import { describe, expect, it, vi } from 'vitest';

const read = { action: 'read', resource: 'ticket' };
const edit = { action: 'edit', resource: 'ticket' };

function deferredResponse(first: unknown, options?: { fallback?: boolean; allowNext?: boolean }) {
  let release: () => void = vi.fn();
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let count = 0;
  const adapter: AxiosAdapter = async (config) => {
    count += 1;
    const data = count === 1 ? first : { permitted: options?.allowNext ?? false };
    if (count === 1) await pending;
    return { data, status: 200, statusText: 'OK', headers: {}, config };
  };
  const client = Permit({
    loggedInUser: 'test',
    backendUrl: '/permissions',
    axiosConfig: { adapter },
    defaultAnswerIfNotExist: options?.fallback ?? false,
  });
  return { client, release, requests: () => count };
}

describe('overlapping requests', () => {
  it('waits for the original load when a second initialization overlaps', async () => {
    const { client, release, requests } = deferredResponse({ permittedList: [true] });
    const first = client.loadLocalStateBulk([read]);
    const second = client.loadLocalState([edit]).then(() => client.check('read', 'ticket'));
    release();
    await expect(second).resolves.toBe(true);
    await first;
    expect(requests()).toBe(1);
  });

  it('shares a failed initialization and permits a retry', async () => {
    const { client, release, requests } = deferredResponse({ permittedList: [] });
    const both = Promise.allSettled([
      client.loadLocalStateBulk([read]),
      client.loadLocalState([read]),
    ]);
    release();
    const results = await both;
    expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    await client.loadLocalState([read]);
    expect(requests()).toBe(2);
  });

  it.each(['single', 'bulk'])(
    'keeps a newer denial when an older %s allow arrives late',
    async (mode) => {
      const { client, release, requests } = deferredResponse(
        mode === 'single' ? { permitted: true } : { permittedList: [true] },
      );
      const older =
        mode === 'single'
          ? client.addKeyToState('read', 'ticket')
          : client.loadLocalStateBulk([read]);
      await client.addKeyToState('read', 'ticket');
      release();
      await older;
      expect(requests()).toBe(2);
      expect(client.check('read', 'ticket')).toBe(false);
      expect(client.getCaslJson()).toEqual([{ action: 'read', subject: 'ticket', inverted: true }]);
    },
  );

  it('keeps a newer allow when a superseded batch fails', async () => {
    const { client, release } = deferredResponse({ permittedList: [] }, { allowNext: true });
    const older = client.loadLocalStateBulk([read, edit]);
    await client.addKeyToState('read', 'ticket');
    release();
    await expect(older).rejects.toThrow('one boolean');
    expect(client.check('read', 'ticket')).toBe(true);
    expect(client.check('edit', 'ticket')).toBe(false);
  });

  it('does not enqueue a stale check after an explicit refresh', async () => {
    const { client, release, requests } = deferredResponse({ permitted: true });
    const pending = client.loadLocalState([read, edit]);
    await client.addKeyToState('edit', 'ticket');
    release();
    await pending;
    expect(requests()).toBe(2);
    expect(client.check('read', 'ticket')).toBe(true);
    expect(client.check('edit', 'ticket')).toBe(false);
  });

  it('updates a live CASL rule instead of retaining two contradictory answers', async () => {
    const { client, release } = deferredResponse({ permitted: true });
    const rules = client.getCaslJson();
    release();
    await client.addKeyToState('read', 'ticket');
    expect(rules[0]?.inverted).toBe(false);
    await client.addKeyToState('read', 'ticket');
    expect(rules).toEqual([{ action: 'read', subject: 'ticket', inverted: true }]);
    client.reset();
    expect(rules).toEqual([]);
  });
});

describe('attribute identity', () => {
  it('compares nested objects by value, preserves array order and distinguishes null', async () => {
    const { client, release } = deferredResponse({ permitted: true });
    release();
    // oxlint-disable-next-line unicorn/no-null -- Verify explicit JSON null versus an omission.
    const empty = null;
    const nested = [{ fee: 0, free: false }, empty];
    await client.addKeyToState(
      'read',
      'ticket',
      { missing: undefined, nested },
      { role: 'user' },
      'POST',
    );
    expect(
      client.check(
        'read',
        'ticket',
        { nested: [{ free: false, fee: 0 }, empty] },
        { role: 'user' },
      ),
    ).toBe(true);
    expect(client.check('read', 'ticket', { missing: empty, nested }, { role: 'user' })).toBe(
      false,
    );
    expect(
      client.check(
        'read',
        'ticket',
        { nested: [empty, { fee: 0, free: false }] },
        { role: 'user' },
      ),
    ).toBe(false);
  });

  it('snapshots pending attributes before the caller changes them', async () => {
    const { client, release } = deferredResponse({ permitted: false }, { allowNext: true });
    const attributes = { tier: 1, timestamp: new Date(0) };
    const pending = client.loadLocalState(
      [edit, { ...read, resourceAttributes: attributes }],
      'POST',
    );
    attributes.tier = 2;
    release();
    await pending;
    expect(client.check('read', 'ticket', attributes)).toBe(false);
    expect(client.check('read', 'ticket', { tier: 1, timestamp: new Date(0).toJSON() })).toBe(true);
  });

  it('keeps different attribute decisions separate when the subject matches', async () => {
    const { client, release } = deferredResponse({ permittedList: [true, false] });
    release();
    await client.loadLocalStateBulk([
      { ...read, resourceAttributes: { tier: 1 } },
      { ...read, resourceAttributes: { tier: 2 } },
    ]);
    expect(client.check('read', 'ticket', { tier: 1 })).toBe(true);
    expect(client.check('read', 'ticket', { tier: 2 })).toBe(false);
  });
});

describe('malformed bulk responses', () => {
  const sparse = [true];
  sparse.length = 2;
  it.each([
    { permittedList: [true, 'false'] },
    { permittedList: sparse },
    { permittedList: [true] },
    { permittedList: [true, true, false] },
    { permittedList: 'yes' },
  ])('denies the entire malformed batch even with a permissive default', async (data) => {
    const { client, release } = deferredResponse(data, { fallback: true });
    release();
    await expect(client.loadLocalStateBulk([read, edit])).rejects.toThrow('one boolean');
    expect(client.check('read', 'ticket')).toBe(false);
    expect(client.check('edit', 'ticket')).toBe(false);
    expect(client.check('other', 'ticket')).toBe(true);
    expect(client.getCaslJson().map((rule) => rule.inverted)).toEqual([true, true]);
  });
});
