import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { AppBindings } from '@/lib/types';
import { RequestLog, logConfigFromEnv, withLog } from '@/lib/logger';

/**
 * Must be the first middleware: it starts the request's log, makes it current for everything
 * after it, and prints the request's single log line once the response is ready.
 */
const requestLogger: MiddlewareHandler<AppBindings> = async (c, next) => {
  const cf = (c.req.raw as { cf?: { colo?: string; country?: string } }).cf;
  // cf-ray matches the ID Cloudflare shows for the request, so the two can be looked up together
  const requestId = c.req.header('cf-ray') ?? crypto.randomUUID();

  const log = new RequestLog(logConfigFromEnv(c.env as unknown as Record<string, string>), {
    kind: 'request',
    requestId,
    method: c.req.method,
    path: c.req.path,
    env: (c.env as { ENVIRONMENT?: string }).ENVIRONMENT,
    origin: c.req.header('origin'),
    colo: cf?.colo,
    country: cf?.country,
  });
  c.set('log', log);

  try {
    await withLog(log, next);
  } finally {
    c.header('X-Request-Id', requestId);
    const user = c.get('user');
    log.flush({
      status: c.res.status,
      route: routePattern(c),
      ...(user ? { userId: user.id, ...(user.role === 'admin' ? { admin: true } : {}) } : {}),
    });
  }
};

/**
 * The matched route's pattern (e.g. /api/data/pull/getManga/:mangaId), for grouping in logs.
 * When only middleware matched (a 404, or auth rejecting before the handler) the patterns are
 * catch-alls like "/*", so the actual path says more.
 */
function routePattern(c: Context) {
  const handler = [...matchedRoutes(c)].reverse().find((r) => r.method !== 'ALL');
  return handler?.path ?? c.req.path;
}

export default requestLogger;
