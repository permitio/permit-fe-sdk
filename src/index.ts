import axios from 'axios';
import {
  fetchPermission,
  requestConfig,
  requestUrl,
  resourceKey,
} from 'permit-fe-sdk/lib/transport';
import type {
  ActionResourceSchema,
  Attributes,
  CaslPermissionSchema,
  HttpMethod,
  PermitCheckSchema,
  PermitProps,
  PermitStateSchema,
} from 'permit-fe-sdk/lib/types';

export type {
  ActionResourceSchema,
  CaslPermissionSchema,
  HttpMethod,
  PermitCheckSchema,
  PermitProps,
  PermitStateSchema,
  ReBACResourceSchema,
} from 'permit-fe-sdk/lib/types';

/** The most recently created client. Keep the returned instance for concurrent sessions. */
export let permitState: PermitCheckSchema;
export let permitCaslState: CaslPermissionSchema[] = [];

function sortedAttributes(attributes: Attributes) {
  return (
    Object.keys(attributes)
      // oxlint-disable-next-line unicorn/no-array-sort -- Fresh keys array, ES2022 target.
      .sort()
      .map((key) => [key, attributes[key]])
  );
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
  customRequestHeaders,
  axiosConfig,
}: PermitProps): PermitCheckSchema {
  if (!loggedInUser || typeof loggedInUser !== 'string') {
    throw new TypeError('loggedInUser is required');
  }
  if (!backendUrl || typeof backendUrl !== 'string') {
    throw new TypeError('backendUrl is required');
  }

  const request = {
    url: backendUrl,
    user: loggedInUser,
    config: requestConfig(customRequestHeaders, axiosConfig),
    fallback: defaultAnswerIfNotExist,
  };
  let state: PermitStateSchema = {};
  const rules: CaslPermissionSchema[] = [];
  let initialized = false;

  function permission({
    action,
    resource,
    userAttributes: effectiveUser = userAttributes,
    resourceAttributes = {},
  }: ActionResourceSchema) {
    return {
      action,
      resource: resourceKey(resource),
      userAttributes: effectiveUser,
      resourceAttributes,
    };
  }

  function keyFor(check: ReturnType<typeof permission>) {
    return JSON.stringify([
      loggedInUser,
      check.action,
      check.resource,
      sortedAttributes(check.userAttributes),
      sortedAttributes(check.resourceAttributes),
    ]);
  }

  async function load(checks: ActionResourceSchema[], method: HttpMethod | 'bulk') {
    if (initialized || checks.length === 0) return;
    initialized = true;
    const current = state;
    try {
      if (method === 'bulk') {
        const payload = checks.map((input) => permission(input));
        const entries = payload.map((check) => ({ check, key: keyFor(check) }));
        const response = await axios.post<{ permittedList: unknown }>(
          requestUrl(backendUrl, loggedInUser),
          { resourcesAndActions: payload },
          request.config,
        );
        const decisions = response.data?.permittedList;
        if (
          !Array.isArray(decisions) ||
          decisions.length !== payload.length ||
          !decisions.every((decision) => typeof decision === 'boolean')
        ) {
          throw new TypeError('Expected one boolean per permission in permittedList');
        }
        if (current !== state) return;
        entries.forEach(({ check, key }, index) => {
          remember(check, key, decisions[index] === true);
        });
      } else {
        for (const check of checks) {
          if (current !== state) return;
          await refresh(check, method);
        }
      }
    } catch (error) {
      if (current === state) initialized = false;
      throw error;
    }
  }

  function remember(check: ReturnType<typeof permission>, key: string, allowed: boolean) {
    state[key] = allowed;
    rules.push({ action: check.action, subject: check.resource, inverted: !allowed });
  }

  async function refresh(input: ActionResourceSchema, method: HttpMethod) {
    const current = state;
    const check = permission(input);
    const key = keyFor(check);
    const allowed = await fetchPermission(request, check, method);
    if (current === state) remember(check, key, allowed);
  }

  const client: PermitCheckSchema = {
    loggedInUser,
    backendUrl,
    defaultAnswerIfNotExist,
    userAttributes,
    get state() {
      return state;
    },
    check(action, resource, resourceAttributes = {}, effectiveUser = userAttributes) {
      const check = permission({
        action,
        resource,
        resourceAttributes,
        userAttributes: effectiveUser,
      });
      return state[keyFor(check)] ?? defaultAnswerIfNotExist;
    },
    addKeyToState(
      action,
      resource,
      resourceAttributes = {},
      effectiveUser = userAttributes,
      method = 'GET',
    ) {
      return refresh(
        { action, resource, resourceAttributes, userAttributes: effectiveUser },
        method,
      );
    },
    loadLocalState: (checks, method = 'GET') => load(checks, method),
    loadLocalStateBulk: (checks) => load(checks, 'bulk'),
    getCaslJson: () => rules,
    reset() {
      state = {};
      rules.length = 0;
      initialized = false;
    },
  };
  permitState = client;
  permitCaslState = rules;
  return client;
}
