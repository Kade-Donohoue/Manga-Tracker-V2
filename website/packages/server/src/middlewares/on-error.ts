import type { ErrorHandler } from 'hono';
import { getLog, rootCause } from '@/lib/logger';

const onError: ErrorHandler = (err, c) => {
  if (err instanceof Response) {
    return err;
  }

  const rawStatus =
    typeof (err as any).statusCode === 'number'
      ? (err as any).statusCode
      : typeof (err as any).status === 'number'
      ? (err as any).status
      : 500;

  const status = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;

  // The cause chain and trimmed stack go to the request's log line (see src/lib/logger.ts)
  const log = c.get('log') ?? getLog();
  if (status >= 500) log.error('Unhandled error', err);
  else log.warn('Request failed', { err: err.message, status });

  // Read the raw var too: if the env check itself failed, c.env was never parsed
  const isProduction = (c.env as { ENVIRONMENT?: string } | undefined)?.ENVIRONMENT === 'production';
  const cause = rootCause(err);
  return c.json(
    {
      message: err.message,
      // The underlying reason, e.g. the database error behind a "Failed query"
      cause,
      requestId: c.res.headers.get('X-Request-Id') ?? c.req.header('cf-ray'),
      stack: isProduction ? undefined : err.stack,
    },
    status
  );
};

export default onError;
