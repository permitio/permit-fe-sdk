import cors from 'cors';
import express from 'express';
import type { ICheckQuery, IResource, Permit } from 'permitio';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseResource(value: unknown): IResource | undefined {
  if (typeof value !== 'string' || !value) return;
  const separator = value.indexOf(':');
  if (separator === -1) return { type: value };
  if (separator === 0 || separator === value.length - 1) return;
  return { type: value.slice(0, separator), key: value.slice(separator + 1) };
}

function parseCheck(user: string, value: unknown): ICheckQuery | undefined {
  if (!isObject(value)) return;
  const { action, resource, userAttributes = {}, resourceAttributes = {} } = value;
  const target = parseResource(resource);
  if (
    typeof action !== 'string' ||
    !action ||
    !target ||
    !isObject(userAttributes) ||
    !isObject(resourceAttributes)
  ) {
    return;
  }
  return {
    user: { key: user, attributes: userAttributes },
    action,
    resource: { ...target, attributes: resourceAttributes },
  };
}

/**
 * Create a local demo backend. Production apps must identify the user from a verified session
 * and look up trusted attributes server-side.
 *
 * @param permit - The server-side Permit client.
 * @param origin - The browser origin allowed to call this demo.
 * @returns An Express application for single and bulk checks.
 */
export function createApp(
  permit: Pick<Permit, 'check' | 'bulkCheck'>,
  origin = 'http://localhost:3000',
) {
  const allowed = URL.parse(origin);
  if (!allowed || !['http:', 'https:'].includes(allowed.protocol) || allowed.origin !== origin) {
    throw new TypeError('DEMO_ORIGIN must be a single HTTP(S) origin without a path');
  }
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: [origin], methods: ['GET', 'POST'] }));
  app.use(express.json());

  app.get('/', async (req, res) => {
    const { user, action } = req.query;
    const resource = parseResource(req.query['resource']);
    if (!user || typeof user !== 'string' || !action || typeof action !== 'string' || !resource) {
      res.status(400).json({ error: 'Provide a user, action and resource.' });
      return;
    }
    const permitted = await permit.check(user, action, resource);
    res.status(permitted ? 200 : 403).json({ permitted });
  });

  app.post('/', async (req, res) => {
    const { user } = req.query;
    const body: unknown = req.body;
    const bulk = isObject(body) && 'resourcesAndActions' in body;
    const checks: unknown = bulk ? body['resourcesAndActions'] : [body];
    if (!user || typeof user !== 'string' || !Array.isArray(checks)) {
      res.status(400).json({ error: 'Provide a user and valid permission checks.' });
      return;
    }
    const queries = checks.map((check) => parseCheck(user, check));
    const [first] = queries;
    if (!first || !queries.every((query) => query !== undefined)) {
      res.status(400).json({ error: 'Provide valid permission checks.' });
      return;
    }
    if (bulk) {
      const permittedList = await permit.bulkCheck(queries);
      res.json({ permittedList });
      return;
    }
    const permitted = await permit.check(first.user, first.action, first.resource);
    res.status(permitted ? 200 : 403).json({ permitted });
  });

  // Express identifies error handlers by the four parameters, including next.
  app.use(((error, _req, res, _next) => {
    const type = isObject(error) ? error['type'] : undefined;
    if (type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON.' });
      return;
    }
    if (type === 'entity.too.large') {
      const payloadTooLarge = 413;
      res.status(payloadTooLarge).json({ error: 'Request body too large.' });
      return;
    }
    if (type === 'charset.unsupported' || type === 'encoding.unsupported') {
      const unsupportedMediaType = 415;
      res.status(unsupportedMediaType).json({ error: 'Unsupported request encoding.' });
      return;
    }
    res.status(502).json({ error: 'Permission check failed.' });
  }) satisfies express.ErrorRequestHandler);
  return app;
}
