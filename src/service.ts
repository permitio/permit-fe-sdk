import {
  isDecisionList,
  isSuccessfulStatus,
  keyPart,
  requestConfig,
  requestUrl,
  resourceKeySuffix,
} from '#transport';
import axios, { type AxiosRequestConfig, type AxiosRequestHeaders } from 'axios';
// oxlint-disable-next-line no-restricted-imports -- Retain the published 1.x declaration path.
import type { ActionResourceSchema, ReBACResourceSchema } from './types';
import { permitState } from '#client';

/**
 * Fetch permissions in bulk from the backend.
 * @deprecated This function will be removed in the next major version.
 * Use the `Permit` factory and its `loadLocalStateBulk` method instead.
 */
export const getBulkPermissionFromBE = async (
  url: string,
  user: string,
  actionsResourcesList: ActionResourceSchema[],
  headers?: AxiosRequestHeaders,
  axiosConfig?: AxiosRequestConfig,
): Promise<boolean[]> => {
  const payload = actionsResourcesList.map((actionResource) => ({
    action: actionResource.action,
    resource:
      typeof actionResource.resource === 'string'
        ? actionResource.resource
        : `${actionResource.resource.type}:${actionResource.resource.key}`,
    resourceAttributes: actionResource.resourceAttributes || {},
  }));

  const config = requestConfig(headers, axiosConfig);
  const target = requestUrl(url, user);
  const response = await axios.post(target, { resourcesAndActions: payload }, config);
  if (!isSuccessfulStatus(response.status)) {
    throw new Error(`Bulk permission request failed with HTTP ${response.status}`);
  }
  // 1.x returns the original body, including envelopes used by factory-compatible backends.
  if (!isDecisionList(response.data) && !isDecisionList(response.data?.permittedList)) {
    throw new TypeError('Expected a boolean array from the bulk permission endpoint');
  }
  return response.data;
};

/**
 * Fetch a single permission from the backend.
 * @deprecated This function will be removed in the next major version.
 * Use the `Permit` factory and its `loadLocalState` or `addKeyToState` methods instead.
 */
// oxlint-disable-next-line max-params -- Published 1.x positional signature.
export const getPermissionFromBE = async (
  url: string,
  user: string,
  action: string,
  resource: string | ReBACResourceSchema,
  defaultPermission: boolean,
  headers?: AxiosRequestHeaders,
  axiosConfig?: AxiosRequestConfig,
): Promise<boolean> => {
  const resourceKey = typeof resource === 'string' ? resource : `${resource.type}:${resource.key}`;
  const config = requestConfig(headers, axiosConfig);

  const target = requestUrl(url, user, { action, resource: resourceKey });
  return await axios
    .get(target, config)
    .then((response) => isSuccessfulStatus(response.status) && response.data?.permitted === true)
    .catch((error) => {
      if (error?.response?.status === 403) {
        return false;
      }
      console.error('Permission request failed. Check your connection and backend configuration.');
      return defaultPermission;
    });
};

/**
 * Generate a unique key for storing permission state.
 * @deprecated This internal utility will be removed in the next major version.
 * Use the `Permit` factory methods which handle state management internally.
 */
export const generateStateKey = (
  action: string,
  resource: string | ReBACResourceSchema,
  resourceAttributes: Record<string, any> = {},
) => {
  const userAttributeKey = `;userAttributes:${JSON.stringify(permitState.userAttributes)}`;
  const resourceAttributeKey = resourceKeySuffix(resourceAttributes);

  const resourceKey = typeof resource === 'string' ? resource : `${resource.type}:${resource.key}`;

  return `action:${keyPart(action)};resource:${keyPart(resourceKey)}${userAttributeKey}${resourceAttributeKey}`;
};
