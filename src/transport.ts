import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import type { Attributes, HttpMethod, Resource } from 'permit-fe-sdk/lib/types';

export function resourceKey(resource: Resource): string {
  return typeof resource === 'string' ? resource : `${resource.type}:${resource.key}`;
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
  }
  return `${path}?${params.toString()}${fragment}`;
}

export function requestConfig(
  headers?: AxiosRequestConfig['headers'],
  config?: AxiosRequestConfig,
): AxiosRequestConfig {
  return { ...config, headers: headers ?? {} };
}

interface PermissionRequest {
  action: string;
  resource: string;
  userAttributes: Attributes;
  resourceAttributes: Attributes;
}

export async function fetchPermission(
  request: { url: string; user: string; config: AxiosRequestConfig; fallback: boolean },
  check: PermissionRequest,
  method: HttpMethod,
): Promise<boolean> {
  const { url, user, config, fallback } = request;
  try {
    const response =
      method === 'POST'
        ? await axios.post<{ permitted: unknown }>(requestUrl(url, user), check, config)
        : await axios.get<{ permitted: unknown }>(requestUrl(url, user, check), config);
    return response.status !== 403 && response.data?.permitted === true;
  } catch (error: unknown) {
    if ((error as AxiosError | undefined)?.response?.status === 403) return false;
    // Axios errors can include credentials in the request and response.
    console.error('Permission request failed. Check your backend connection and configuration.');
    return fallback;
  }
}
