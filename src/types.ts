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
  /** Defaults to false. An explicit denial never uses this fallback. */
  defaultAnswerIfNotExist?: boolean;
  /** Custom request headers take precedence. Headers in axiosConfig are ignored. */
  customRequestHeaders?: AxiosRequestConfig['headers'];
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
  /** Initialize this instance with one POST containing all permissions. */
  loadLocalStateBulk: (checks: ActionResourceSchema[]) => Promise<void>;
  getCaslJson: () => CaslPermissionSchema[];
  /** Discard this instance's decisions, including any requests still in flight. */
  reset: () => void;
}
