import {
  fetchPermission,
  fetchPermissions,
  type PermissionRequest,
  resourceKey,
  snapshotConfig,
} from 'permit-fe-sdk/lib/transport.js';
import type {
  ActionResourceSchema,
  Attributes,
  CaslPermissionSchema,
  HttpMethod,
  PermitCheckSchema,
  PermitProps,
  PermitStateSchema,
} from 'permit-fe-sdk/lib/types.js';

export type {
  ActionResourceSchema,
  CaslPermissionSchema,
  HttpMethod,
  PermitCheckSchema,
  PermitProps,
  PermitStateSchema,
  ReBACResourceSchema,
} from 'permit-fe-sdk/lib/types.js';

/** The most recently created client. Keep the returned instance for concurrent sessions. */
export let permitState: PermitCheckSchema;
export let permitCaslState: CaslPermissionSchema[] = [];

function sortedFields(_key: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const fields = value as Attributes;
  // oxlint-disable-next-line unicorn/no-array-sort -- Fresh keys array, ES2022 target.
  const keys = Object.keys(fields).sort();
  return Object.fromEntries(keys.map((key) => [key, fields[key]]));
}

interface Entry {
  key: string;
  check: PermissionRequest;
}

function permissionCache() {
  const rules: CaslPermissionSchema[] = [];
  const rulesByKey = new Map<string, CaslPermissionSchema>();
  const pending = new Map<string, Entry>();
  let state: PermitStateSchema = {};

  function remember(entry: Entry, allowed: boolean) {
    const { key, check } = entry;
    if (pending.get(key) !== entry) return;
    pending.delete(key);
    state[key] = allowed;
    const existing = rulesByKey.get(key);
    if (existing) {
      existing.inverted = !allowed;
      return;
    }
    const rule = { action: check.action, subject: check.resource, inverted: !allowed };
    rulesByKey.set(key, rule);
    rules.push(rule);
  }

  return {
    get state() {
      return state;
    },
    rules,
    pending,
    remember,
    reset() {
      state = {};
      rules.length = 0;
      rulesByKey.clear();
      pending.clear();
    },
  };
}

/**
 * Create an independent frontend permission cache for a signed-in user.
 *
 * @param props - User, backend URL, and request options.
 * @returns A client that fetches decisions and reads them locally.
 * @throws TypeError when the user or backend URL is missing.
 */
export function Permit({
  loggedInUser,
  userAttributes = {},
  backendUrl,
  defaultAnswerIfNotExist = false,
  axiosConfig = {},
}: PermitProps): PermitCheckSchema {
  if (!loggedInUser || typeof loggedInUser !== 'string') {
    throw new TypeError('loggedInUser is required');
  }
  if (!backendUrl || typeof backendUrl !== 'string') {
    throw new TypeError('backendUrl is required');
  }

  const backend = { url: backendUrl, user: loggedInUser, config: snapshotConfig(axiosConfig) };
  const cache = permissionCache();
  let initialization: Promise<void> | undefined;

  function snapshot(input: ActionResourceSchema): Entry | undefined {
    try {
      const {
        action,
        resource,
        userAttributes: effectiveUser = userAttributes,
        resourceAttributes = {},
      } = input;
      // Apply native JSON conversions, including boxed primitives, before sorting object keys.
      const json = JSON.stringify({
        action,
        resource: resourceKey(resource),
        userAttributes: effectiveUser,
        resourceAttributes,
      });
      const check: PermissionRequest = JSON.parse(json);
      return { key: JSON.stringify(check, sortedFields), check };
    } catch {
      // A caller's getter or toJSON error can contain sensitive attribute values.
      return undefined;
    }
  }

  async function execute(inputs: ActionResourceSchema[], method: HttpMethod | 'bulk') {
    // Snapshot queued checks before the first await. A later refresh supersedes even queued work.
    const current = cache.state;
    const entries: Entry[] = [];
    for (const input of inputs) {
      const entry = snapshot(input);
      if (cache.state !== current) return;
      if (entry) {
        entries.push(entry);
        cache.pending.set(entry.key, entry);
      }
    }
    try {
      if (entries.length !== inputs.length) {
        throw new TypeError('Permission checks must be JSON serializable.');
      }
      if (method === 'bulk') {
        const answers = await fetchPermissions(
          backend,
          entries.map((entry) => entry.check),
        );
        entries.forEach((entry, index) => cache.remember(entry, answers[index] === true));
        return;
      }
      for (const entry of entries) {
        if (cache.pending.get(entry.key) === entry) {
          const allowed = await fetchPermission(backend, entry.check, method);
          cache.remember(entry, allowed);
        }
      }
    } catch (error) {
      for (const entry of entries) cache.remember(entry, false);
      throw error;
    }
  }

  function load(checks: ActionResourceSchema[], method: HttpMethod | 'bulk') {
    if (initialization) return initialization;
    if (checks.length === 0) return Promise.resolve();
    // Publish the shared promise before synchronous request hooks can reset or reload the client.
    let start!: (request: Promise<void>) => void;
    const current = new Promise<void>((resolve) => {
      start = resolve;
    }).catch((error: unknown) => {
      if (initialization === current) initialization = undefined;
      throw error;
    });
    initialization = current;
    start(execute(checks, method));
    return current;
  }

  const client: PermitCheckSchema = {
    loggedInUser,
    backendUrl,
    defaultAnswerIfNotExist,
    userAttributes,
    get state() {
      return cache.state;
    },
    check(action, resource, resourceAttributes = {}, effectiveUser = userAttributes) {
      const entry = snapshot({
        action,
        resource,
        resourceAttributes,
        userAttributes: effectiveUser,
      });
      if (!entry) return false;
      return cache.state[entry.key] ?? defaultAnswerIfNotExist;
    },
    addKeyToState(
      action,
      resource,
      resourceAttributes = {},
      effectiveUser = userAttributes,
      method = 'GET',
    ) {
      return execute(
        [{ action, resource, resourceAttributes, userAttributes: effectiveUser }],
        method,
      );
    },
    loadLocalState: (checks, method = 'GET') => load(checks, method),
    loadLocalStateBulk: (checks) => load(checks, 'bulk'),
    getCaslJson: () => cache.rules,
    reset() {
      cache.reset();
      initialization = undefined;
    },
  };
  permitState = client;
  permitCaslState = cache.rules;
  return client;
}
