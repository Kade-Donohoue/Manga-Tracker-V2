import type { ErrorHandler } from 'hono';
import type { StatusCode, ContentfulStatusCode } from 'hono/utils/http-status';

/**
 * Messages from the error's cause chain, innermost last. Drizzle wraps database errors as
 * "Failed query: <sql> params: ..." and puts the real reason (e.g. "UNIQUE constraint failed:
 * mangaData.sourceId") in `cause`.
 */
function causeChain(err: unknown): string[] {
  const messages: string[] = [];
  let current = (err as { cause?: unknown })?.cause;
  for (let depth = 0; current && depth < 5; depth++) {
    const message =
      current instanceof Error ? current.message : typeof current === 'string' ? current : '';
    if (message) messages.push(message);
    current = (current as { cause?: unknown })?.cause;
  }
  return messages;
}

/** Drizzle's "Failed query" messages include every bound parameter; keep logs readable. */
function shorten(message: string, max = 600) {
  return message.length > max ? `${message.slice(0, max)}… (${message.length} chars)` : message;
}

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

  // eslint-disable-next-line node/prefer-global/process
  const env = c.env?.NODE_ENV;
  const causes = causeChain(err);
  const rootCause = causes.at(-1);
  console.error(
    `${c.req.method} ${c.req.path} failed: ${rootCause ?? shorten(err.message)}` +
      (rootCause ? `\n  while: ${shorten(err.message)}` : ''),
    env === 'production' ? '' : `\n${err.stack ?? ''}`
  );
  return c.json(
    {
      message: err.message,
      // The underlying reason, e.g. the database error behind a "Failed query"
      cause: rootCause,

      stack: env === 'production' ? undefined : err.stack,
    },
    status
  );
};

export default onError;
