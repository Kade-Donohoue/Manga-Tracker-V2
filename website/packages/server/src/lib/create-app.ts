import { Hono } from 'hono';
import withSession from '@/middlewares/with-session';
import notFound from '@/middlewares/not-found';
import onError from '@/middlewares/on-error';
import authCors from '@/middlewares/auth-cors';
import requestLogger from '@/middlewares/request-logger';
import { createEnv } from '@/env';
import { AppBindings } from '@/lib/types';

export function createRouter() {
  return new Hono<AppBindings>({
    strict: false,
  });
}

export default function createApp() {
  const app = createRouter();
  // First, so the env check, CORS and session lookup are covered by the request's log line
  app.use(requestLogger);
  app.use((c, next) => {
    c.env = createEnv(Object.assign(c.env));
    return next();
  });

  app.use('/api/*', authCors);
  app.use('*', withSession);

  app.onError(onError);
  app.notFound(notFound);
  return app;
}
