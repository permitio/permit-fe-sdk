import axios, { type AxiosError, type AxiosRequestConfig, mergeConfig } from 'axios';
import type { Attributes, HttpMethod, Resource } from 'permit-fe-sdk/lib/types.js';

export function resourceKey(resource: Resource): string {
  return typeof resource === 'string' ? resource : `${resource.type}:${resource.key}`;
}

const permissionParams = new Set(['user', 'action', 'resource']);

/**
 * Snapshot a client's Axios options without duplicating the SDK's permission parameters.
 *
 * @param config - Caller-owned options, including credentials and response transforms.
 * @returns Axios options scoped to the new client.
 */
export function snapshotConfig(config: AxiosRequestConfig): AxiosRequestConfig {
  const snapshot = mergeConfig({}, config);
  const params: unknown = snapshot.params;
  if (params instanceof URLSearchParams) {
    const query = new URLSearchParams(params);
    for (const name of permissionParams) query.delete(name);
    snapshot.params = query;
  } else if (params && typeof params === 'object') {
    const prototype = Object.getPrototypeOf(params);
    if (prototype === Object.prototype || prototype === null) {
      snapshot.params = Object.fromEntries(
        Object.entries(params).filter(([name]) => !permissionParams.has(name)),
      );
    }
  }
  return snapshot;
}

export function requestUrl(
  url: string,
  user: string,
  check?: { action: string; resource: string },
) {
  const hashStart = url.indexOf('#');
  const fragment = hashStart === -1 ? '' : url.slice(hashStart);
  const target = hashStart === -1 ? url : url.slice(0, hashStart);
  const queryStart = target.indexOf('?');
  const path = queryStart === -1 ? target : target.slice(0, queryStart);
  const params = new URLSearchParams(queryStart === -1 ? '' : target.slice(queryStart));
  params.set('user', user);
  if (check) {
    params.set('action', check.action);
    params.set('resource', check.resource);
  } else {
    params.delete('action');
    params.delete('resource');
  }
  return `${path}?${params.toString()}${fragment}`;
}

export interface PermissionRequest {
  action: string;
  resource: string;
  userAttributes: Attributes;
  resourceAttributes: Attributes;
}

interface Backend {
  url: string;
  user: string;
  config: AxiosRequestConfig;
}

function successful(status: number) {
  const redirect = 300;
  return Number.isInteger(status) && status >= 200 && status < redirect;
}

/** A failed single check is a denial, even when Axios resolves an error status. */
export async function fetchPermission(
  { url, user, config }: Backend,
  check: PermissionRequest,
  method: HttpMethod,
): Promise<boolean> {
  try {
    const response =
      method === 'POST'
        ? await axios.post<{ permitted: unknown }>(requestUrl(url, user), check, config)
        : await axios.get<{ permitted: unknown }>(requestUrl(url, user, check), config);
    return successful(response.status) && response.data?.permitted === true;
  } catch (error: unknown) {
    if ((error as AxiosError | undefined)?.response?.status !== 403) {
      console.error('Permission request failed. Check your backend connection and configuration.');
    }
    return false;
  }
}

function bulkFailure(status?: number) {
  // Preserve the HTTP status for consumers without retaining Axios headers, bodies or config.
  if (!Number.isInteger(status)) {
    return new Error('Bulk permission request failed. Check your backend connection.');
  }
  return Object.assign(new Error(`Bulk permission request failed with HTTP ${status}.`), {
    response: { status },
  });
}

async function postBatch({ url, user, config }: Backend, resourcesAndActions: PermissionRequest[]) {
  try {
    return await axios.post<{ permittedList: unknown }>(
      requestUrl(url, user),
      { resourcesAndActions },
      config,
    );
  } catch (error: unknown) {
    throw bulkFailure((error as AxiosError | undefined)?.response?.status);
  }
}

/**
 * Request an ordered batch and validate every result before updating the cache.
 *
 * @param backend - Customer backend and Axios options.
 * @param resourcesAndActions - Normalized checks in display order.
 * @returns One boolean decision for each check.
 * @throws Error on transport failure, non-success status or malformed results.
 */
export async function fetchPermissions(
  backend: Backend,
  resourcesAndActions: PermissionRequest[],
): Promise<boolean[]> {
  const response = await postBatch(backend, resourcesAndActions);
  if (!successful(response.status)) throw bulkFailure(response.status);
  const answers = response.data?.permittedList;
  if (
    !Array.isArray(answers) ||
    answers.length !== resourcesAndActions.length ||
    ![...answers].every((value) => typeof value === 'boolean')
  ) {
    throw new TypeError('Expected one boolean per permission in permittedList');
  }
  return answers;
}
