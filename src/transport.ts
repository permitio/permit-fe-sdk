import type { AxiosRequestConfig, AxiosRequestHeaders } from 'axios';

const reservedFields = ['user', 'action', 'resource'];

/**
 * Build a permission URL without duplicating the identity or encoding identifiers twice.
 *
 * @param url - Absolute or relative backend endpoint.
 * @param user - Current session user.
 * @param check - GET parameters. POST sends these fields in the body.
 * @returns The URL with the backend's other parameters and fragment preserved.
 */
export function requestUrl(
  url: string,
  user: string,
  check?: { action: string; resource: string },
): string {
  const hash = url.indexOf('#');
  const suffix = hash === -1 ? '' : url.slice(hash);
  const target = hash === -1 ? url : url.slice(0, hash);
  const query = target.indexOf('?');
  const path = query === -1 ? target : target.slice(0, query);
  const params = new URLSearchParams(query === -1 ? '' : target.slice(query));
  params.set('user', user);
  if (check) {
    params.set('action', check.action);
    params.set('resource', check.resource);
  } else {
    params.delete('action');
    params.delete('resource');
  }
  // Keep 1.x resource separators literal on the ES2015 target.
  // oxlint-disable-next-line unicorn/prefer-string-replace-all -- replaceAll requires ES2021.
  return `${path}?${params.toString().replace(/%3A/gu, ':')}${suffix}`;
}

/**
 * Keep SDK query fields authoritative when Axios appends additional parameters.
 *
 * @param headers - Custom headers, which take precedence in 1.x.
 * @param config - Axios options supplied by the caller.
 * @returns Request options with conflicting parameters removed from a copy.
 */
export function requestConfig(
  headers?: AxiosRequestHeaders,
  config?: AxiosRequestConfig,
): AxiosRequestConfig {
  const options = { ...config, headers: { ...headers } };
  const params: unknown = options.params;
  if (params instanceof URLSearchParams) {
    const copy = new URLSearchParams(params);
    for (const field of reservedFields) copy.delete(field);
    options.params = copy;
  } else if (params && typeof params === 'object') {
    const copy: Record<string, unknown> = { ...params };
    for (const field of reservedFields) delete copy[field];
    options.params = copy;
  }
  return options;
}

/** Axios can resolve error responses when the caller supplies validateStatus. */
export function isSuccessfulStatus(status: number): boolean {
  const redirect = 300;
  return Number.isInteger(status) && status >= 200 && status < redirect;
}

/** Check every slot, including holes skipped by Array.prototype.every. */
export function isDecisionList(value: unknown): value is boolean[] {
  if (!Array.isArray(value)) return false;
  for (const decision of value) {
    if (typeof decision !== 'boolean') return false;
  }
  return true;
}

/** Escape only the separators that can turn a literal identifier into another cache field. */
export function keyPart(value: string): string {
  // oxlint-disable-next-line unicorn/prefer-string-replace-all -- ES2015 target.
  return value.replace(/%/gu, '%25').replace(/;/gu, '%3B');
}

/** Preserve the sorted top-level resource keys used by both 1.x cache formats. */
export function resourceKeySuffix(attributes: Record<string, unknown>): string {
  // oxlint-disable-next-line unicorn/no-array-sort -- ES2015 lacks toSorted and keys returns a copy.
  const keys = Object.keys(attributes).sort();
  if (keys.length === 0) return '';
  const sorted: Record<string, unknown> = Object.create(null);
  for (const key of keys) sorted[key] = attributes[key];
  return `;resourceAttributes:${JSON.stringify(sorted)}`;
}
