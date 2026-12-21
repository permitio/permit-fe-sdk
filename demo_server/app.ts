import cors from 'cors';
import express from 'express';
import type { Permit } from 'permitio';

interface Check {
  action: string;
  resource: string;
  userAttributes?: Record<string, unknown>;
  resourceAttributes?: Record<string, unknown>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validCheck(value: unknown): value is Check {
  if (!isObject(value)) return false;
  const { action, resource, userAttributes, resourceAttributes } = value;
  return (
    typeof action === 'string' &&
    action.length > 0 &&
    typeof resource === 'string' &&
    resource.length > 0 &&
    (userAttributes === undefined || isObject(userAttributes)) &&
    (resourceAttributes === undefined || isObject(resourceAttributes))
  );
}

/**
 * Create a local demo backend. Production apps must identify the user from a verified session
 * and look up trusted attributes server-side.
 *
 * @param permit - The server-side Permit client.
 * @param origin - The browser origin allowed to call this demo.
 * @returns An Express application for single and bulk checks.
 */
export function createApp(permit: Pick<Permit, 'check'>, origin = 'http://localhost:3000') {
  const allowed = URL.parse(origin);
  if (!allowed || !['http:', 'https:'].includes(allowed.protocol) || allowed.origin !== origin) {
    throw new TypeError('DEMO_ORIGIN must be a single HTTP(S) origin without a path');
  }
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: [origin], methods: ['GET', 'POST'] }));
  app.use(express.json());

  app.get('/', async (req, res) => {
    const { user, action, resource } = req.query;
    if (
      !user ||
      typeof user !== 'string' ||
      !action ||
      typeof action !== 'string' ||
      !resource ||
      typeof resource !== 'string'
    ) {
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
    if (
      !user ||
      typeof user !== 'string' ||
      !Array.isArray(checks) ||
      checks.length === 0 ||
      !checks.every((item) => validCheck(item))
    ) {
      res.status(400).json({ error: 'Provide a user and valid permission checks.' });
      return;
    }
    const permittedList = await Promise.all(
      checks.map((check) => {
        const { action, resource, userAttributes = {}, resourceAttributes = {} } = check;
        const separator = resource.indexOf(':');
        const target =
          separator === -1
            ? { type: resource }
            : { type: resource.slice(0, separator), key: resource.slice(separator + 1) };
        return permit.check({ key: user, attributes: userAttributes }, action, {
          ...target,
          attributes: resourceAttributes,
        });
      }),
    );
    if (bulk) {
      res.json({ permittedList });
      return;
    }
    const [permitted] = permittedList;
    res.status(permitted ? 200 : 403).json({ permitted });
  });

  // Express identifies error handlers by the four parameters, including next.
  app.use(((error, _req, res, _next) => {
    if (isObject(error) && error['type'] === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON.' });
      return;
    }
    res.status(502).json({ error: 'Permission check failed.' });
  }) satisfies express.ErrorRequestHandler);
  return app;
}
