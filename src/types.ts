import type { AxiosRequestConfig } from 'axios';

export type HttpMethod = 'GET' | 'POST';
export type Attributes = Record<string, unknown>;
export type Resource = string | ReBACResourceSchema;

export interface ReBACResourceSchema {
  type: string;
  key: string;
}

export interface ActionResourceSchema {
  action: string;
  resource: Resource;
  userAttributes?: Attributes;
  resourceAttributes?: Attributes;
}

export interface CaslPermissionSchema {
  action: string;
  subject: string;
  inverted: boolean;
}

export interface PermitStateSchema {
  [key: string]: boolean;
}

export interface PermitProps {
  loggedInUser: string;
  backendUrl: string;
  /** Default user attributes for POST requests and cache lookups. */
  userAttributes?: Attributes;
  /** Only for a cache miss. Failed checks and explicit denials always return false. */
  defaultAnswerIfNotExist?: boolean;
  /** Axios options, including headers, timeout and cross-origin credentials. */
  axiosConfig?: AxiosRequestConfig;
}

export interface PermitCheckSchema {
  loggedInUser: string;
  userAttributes: Attributes;
  backendUrl: string;
  defaultAnswerIfNotExist: boolean;
  state: PermitStateSchema;
  /** Look up a decision. Supply the same attributes as the original check. */
  check: (
    action: string,
    resource: Resource,
    resourceAttributes?: Attributes,
    userAttributes?: Attributes,
  ) => boolean;
  /** Fetch or refresh one decision, using GET unless POST is requested. */
  addKeyToState: (
    action: string,
    resource: Resource,
    resourceAttributes?: Attributes,
    userAttributes?: Attributes,
    method?: HttpMethod,
  ) => Promise<void>;
  /** Initialize this instance with one backend request per permission. */
  loadLocalState: (checks: ActionResourceSchema[], method?: HttpMethod) => Promise<void>;
  /** Initialize in one POST. Invalid or failed batches reject and deny the requested checks. */
  loadLocalStateBulk: (checks: ActionResourceSchema[]) => Promise<void>;
  /** Rules omit attributes. Use check() to distinguish attribute-dependent decisions. */
  getCaslJson: () => CaslPermissionSchema[];
  /** Discard this instance's decisions, including any requests still in flight. */
  reset: () => void;
}
