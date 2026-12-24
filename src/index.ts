import {
  isDecisionList,
  isSuccessfulStatus,
  keyPart,
  requestConfig,
  requestUrl,
  resourceKeySuffix,
} from '#transport';
import axios, { type AxiosRequestConfig, type AxiosRequestHeaders } from 'axios';

/**
 * HTTP method type for permission check requests.
 * - 'GET': Traditional permission check without attributes in the body
 * - 'POST': ABAC-enabled permission check with user and resource attributes in the request body
 */
export type HttpMethod = 'GET' | 'POST';

export interface PermitCheckSchema {
  loggedInUser: string;
  userAttributes: Record<string, any>;
  backendUrl: string;
  defaultAnswerIfNotExist: boolean;
  state: PermitStateSchema;
  check: (
    action: string,
    resource: string | ReBACResourceSchema,
    userAttributes: Record<string, any>,
    resourceAttributes?: Record<string, any>,
  ) => boolean;
  addKeyToState: (
    action: string,
    resource: string | ReBACResourceSchema,
    resourceAttributes?: Record<string, any>,
    userAttributes?: Record<string, any>,
    method?: HttpMethod,
  ) => Promise<void>;
  loadLocalState: (
    actionsResourcesList: ActionResourceSchema[],
    method?: HttpMethod,
  ) => Promise<void>;
  getCaslJson: () => CaslPermissionSchema[];
  loadLocalStateBulk: (actionsResourcesList: ActionResourceSchema[]) => Promise<void>;
  reset: () => void;
}

export interface CaslPermissionSchema {
  action: string;
  subject: string;
  inverted: boolean;
}

export interface PermitStateSchema {
  [key: string]: boolean;
}

export interface ActionResourceSchema {
  action: string;
  resource: string | ReBACResourceSchema;
  userAttributes?: Record<string, any>;
  resourceAttributes?: Record<string, any>;
}

export interface ReBACResourceSchema {
  type: string;
  key: string;
}

export let permitState: PermitCheckSchema;
export let permitCaslState: CaslPermissionSchema[] = [];

export type PermitProps = {
  /** The unique identifier of the logged-in user for permission checks */
  loggedInUser: string;
  /** Optional attributes associated with the user for ABAC policies */
  userAttributes?: Record<string, any>;
  /** The URL of your backend permission check endpoint */
  backendUrl: string;
  /** Default permission value when a check is not found in local state (default: false) */
  defaultAnswerIfNotExist?: boolean;
  /**
   * Custom headers to include in permission check requests.
   * @deprecated This option will be replaced by `axiosConfig.headers` in the next major version.
   * For now, headers must still be provided via `customRequestHeaders`; `axiosConfig.headers` is
   * currently ignored.
   */
  customRequestHeaders?: AxiosRequestHeaders;
  /**
   * Axios request configuration for advanced use cases like CORS credentials or timeouts.
   * Note: any `axiosConfig.headers` you pass here will be overridden by `customRequestHeaders`.
   * For now, configure headers via `customRequestHeaders`;
   * in the next major version, headers will instead be read from `axiosConfig.headers`.
   */
  axiosConfig?: AxiosRequestConfig;
};

const getBulkPermissionFromBE = async (
  url: string,
  user: string,
  payload: ActionResourceSchema[],
  config: AxiosRequestConfig,
): Promise<boolean[]> => {
  const target = requestUrl(url, user);
  const response = await axios.post(target, { resourcesAndActions: payload }, config);
  if (!isSuccessfulStatus(response.status)) {
    throw new Error(`Bulk permission request failed with HTTP ${response.status}`);
  }
  const decisions = response.data?.permittedList;
  if (!isDecisionList(decisions) || decisions.length !== payload.length) {
    throw new TypeError('Expected one boolean per permission in permittedList');
  }
  return decisions;
};

const generateStateKey = (
  action: string,
  resource: string | ReBACResourceSchema,
  resourceAttributes: Record<string, any>,
  userAttributes: Record<string, any>,
): string => {
  const userAttributeKey = `;userAttributes:${JSON.stringify(userAttributes)}`;
  const resourceAttributeKey = resourceKeySuffix(resourceAttributes);

  const resourceKey = typeof resource === 'string' ? resource : `${resource.type}:${resource.key}`;

  return `user:${userAttributeKey};action:${keyPart(action)};resource:${keyPart(resourceKey)}${resourceAttributeKey}`;
};

function snapshot(
  input: ActionResourceSchema,
): Required<Pick<ActionResourceSchema, 'userAttributes' | 'resourceAttributes'>> {
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- Snapshot the JSON wire values.
  return JSON.parse(
    JSON.stringify({
      userAttributes: input.userAttributes ?? {},
      resourceAttributes: input.resourceAttributes ?? {},
    }),
  );
}

/**
 * Initialize the Permit SDK for frontend permission checks.
 *
 * @param props - Configuration options for the Permit SDK
 * @param props.loggedInUser - The unique identifier of the logged-in user
 * @param props.userAttributes - Optional attributes associated with the user for ABAC policies
 * @param props.backendUrl - The URL of your backend permission check endpoint
 * @param props.defaultAnswerIfNotExist - Default permission value when not found in state (default: false)
 * @param props.customRequestHeaders - Custom headers for requests (deprecated: use axiosConfig.headers in next version)
 * @param props.axiosConfig - Axios config for CORS credentials, timeouts, etc. (headers currently ignored)
 * @returns The Permit state object with permission check methods.
 *
 * @example
 * ```typescript
 * const permit = Permit({
 *   loggedInUser: 'user-123',
 *   backendUrl: '/api/permit-check',
 *   axiosConfig: { withCredentials: true, timeout: 10000 },
 * });
 *
 * await permit.loadLocalStateBulk([
 *   { action: 'read', resource: 'document' },
 *   { action: 'write', resource: 'document' },
 * ]);
 *
 * if (permit.check('read', 'document')) {
 *   // User has permission
 * }
 * ```
 */
export const Permit = ({
  loggedInUser,
  userAttributes = {},
  backendUrl,
  defaultAnswerIfNotExist = false,
  customRequestHeaders,
  axiosConfig,
}: PermitProps) => {
  if (!loggedInUser) throw new Error('loggedInUser is required');
  if (!backendUrl || typeof backendUrl !== 'string') {
    throw new Error('backendUrl is required, put your backend check url here');
  }

  const config = requestConfig(customRequestHeaders, axiosConfig);
  const rules: CaslPermissionSchema[] = permitState ? [] : permitCaslState;
  const byKey = new Map<string, CaslPermissionSchema>();
  const pending = new Map<string, Entry>();
  let initialization: Promise<void> | undefined;

  function prepare(input: ActionResourceSchema) {
    const { action, resource } = input;
    const subject = typeof resource === 'string' ? resource : `${resource.type}:${resource.key}`;
    const attributes = snapshot(input);
    const key = generateStateKey(
      action,
      subject,
      attributes.resourceAttributes,
      input.userAttributes ? attributes.userAttributes : client.userAttributes,
    );
    return { key, check: { action, resource: subject, ...attributes } };
  }

  type Entry = ReturnType<typeof prepare>;

  function remember(entry: Entry, allowed: boolean) {
    const { key, check } = entry;
    if (pending.get(key) !== entry) return;
    pending.delete(key);
    client.state[key] = allowed;
    const previous = byKey.get(key);
    if (previous) {
      previous.inverted = !allowed;
      return;
    }
    const rule = { action: check.action, subject: check.resource, inverted: !allowed };
    byKey.set(key, rule);
    rules.push(rule);
  }

  async function refresh(entry: Entry, method: HttpMethod) {
    const { action, resource } = entry.check;
    const url = requestUrl(
      backendUrl,
      loggedInUser,
      method === 'POST' ? undefined : { action, resource },
    );
    let allowed: boolean;
    try {
      const response =
        method === 'POST'
          ? await axios.post(url, entry.check, config)
          : await axios.get(url, config);
      allowed = isSuccessfulStatus(response.status) && response.data?.permitted === true;
    } catch (error) {
      if ((error as { response?: { status?: number } })?.response?.status === 403) {
        allowed = false;
      } else {
        console.error(
          'Permission request failed. Check your connection and backend configuration.',
        );
        allowed = defaultAnswerIfNotExist;
      }
    }
    remember(entry, allowed);
  }

  async function execute(checks: ActionResourceSchema[], method: HttpMethod | 'bulk') {
    const current = client.state;
    const entries = checks.map((input) => prepare(input));
    if (current !== client.state) return;
    for (const item of entries) pending.set(item.key, item);
    if (method === 'bulk') {
      try {
        const decisions = await getBulkPermissionFromBE(
          backendUrl,
          loggedInUser,
          entries.map((item) => item.check),
          config,
        );
        entries.forEach((item, index) => remember(item, decisions[index] === true));
      } finally {
        for (const item of entries) {
          if (pending.get(item.key) === item) pending.delete(item.key);
        }
      }
      return;
    }
    for (const item of entries) {
      if (pending.get(item.key) === item) await refresh(item, method);
    }
  }

  function load(checks: ActionResourceSchema[], method: HttpMethod | 'bulk') {
    if (initialization) return initialization;
    if (checks.length === 0) return Promise.resolve();
    // Register the load before any synchronous Axios adapter can call reset().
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
    state: {},
    userAttributes,
    check(action, resource, attributes, resourceAttributes) {
      // Three arguments historically used resource attributes. Four follow the declaration.
      const user = resourceAttributes === undefined ? client.userAttributes : attributes;
      const key = generateStateKey(
        action,
        resource,
        resourceAttributes ?? attributes ?? {},
        user ?? {},
      );
      return client.state[key] ?? defaultAnswerIfNotExist;
    },
    addKeyToState(
      action,
      resource,
      resourceAttributes = {},
      user = client.userAttributes,
      method = 'GET',
    ) {
      return execute([{ action, resource, resourceAttributes, userAttributes: user }], method);
    },
    loadLocalState: (checks, method = 'GET') => load(checks, method),
    loadLocalStateBulk: (checks) => load(checks, 'bulk'),
    getCaslJson: () => rules,
    reset() {
      client.state = {};
      rules.length = 0;
      byKey.clear();
      pending.clear();
      initialization = undefined;
    },
  };

  permitCaslState = rules;
  permitState = client;
  return client;
};
