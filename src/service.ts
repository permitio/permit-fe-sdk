import axios, { type AxiosRequestConfig } from 'axios';
import { permitState } from 'permit-fe-sdk';
import {
  fetchPermission,
  requestConfig,
  requestUrl,
  resourceKey,
} from 'permit-fe-sdk/lib/transport';
import type { ActionResourceSchema, Attributes, Resource } from 'permit-fe-sdk/lib/types';

/** @deprecated Use Permit().loadLocalStateBulk for the current bulk response format. */
export async function getBulkPermissionFromBE(
  url: string,
  user: string,
  checks: ActionResourceSchema[],
  headers?: AxiosRequestConfig['headers'],
  axiosConfig?: AxiosRequestConfig,
): Promise<boolean[]> {
  const resourcesAndActions = checks.map(({ action, resource, resourceAttributes = {} }) => ({
    action,
    resource: resourceKey(resource),
    resourceAttributes,
  }));
  const response = await axios.post<boolean[]>(
    requestUrl(url, user),
    { resourcesAndActions },
    requestConfig(headers, axiosConfig),
  );
  return response.data;
}

/** @deprecated Use Permit().loadLocalState or Permit().addKeyToState. */
export function getPermissionFromBE(
  url: string,
  user: string,
  action: string,
  resource: Resource,
  ...options: [
    fallback: boolean,
    headers?: AxiosRequestConfig['headers'],
    config?: AxiosRequestConfig,
  ]
): Promise<boolean> {
  const [fallback, headers, config] = options;
  return fetchPermission(
    { url, user, fallback, config: requestConfig(headers, config) },
    { action, resource: resourceKey(resource), resourceAttributes: {}, userAttributes: {} },
    'GET',
  );
}

/** @deprecated This key belongs to the legacy service, not an instance's permission cache. */
export function generateStateKey(action: string, resource: Resource, attributes: Attributes = {}) {
  const sorted = Object.fromEntries(
    Object.keys(attributes)
      // oxlint-disable-next-line unicorn/no-array-sort -- Fresh keys array, ES2022 target.
      .sort()
      .map((key) => [key, attributes[key]]),
  );
  const user = JSON.stringify(permitState.userAttributes);
  const suffix =
    Object.keys(sorted).length > 0 ? `;resourceAttributes:${JSON.stringify(sorted)}` : '';
  return `action:${action};resource:${resourceKey(resource)};userAttributes:${user}${suffix}`;
}
