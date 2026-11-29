import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Structured logging built for Workers Logs' free-plan quota (200k events/day, where every
 * console.* call is one event).
 *
 * Each request or cron run gets one RequestLog. Code adds context with `log.set()` and records
 * events with `log.info/warn/error()`. Nothing is printed while the work runs; at the end
 * `flush()` prints a single JSON line (the "wide event") holding all of it, so a request costs
 * at most one log event. Workers Logs indexes the JSON fields, so the dashboard can filter on
 * any of them (e.g. `route = "/api/data/add/addManga" AND status >= 500`).
 *
 * The line is always printed when the request warned, errored, returned 5xx or was slow.
 * Everything else is kept at LOG_SAMPLE_RATE (tail sampling: unlike head_sampling_rate it never
 * drops the requests you need).
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFields = Record<string, unknown>;

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface LogConfig {
  /** Lowest level recorded; lower events are dropped. */
  level: LogLevel;
  /** Fraction (0-1) of uneventful requests that are still printed. */
  sampleRate: number;
  /** Requests at least this slow (ms) are always printed. */
  slowMs: number;
}

/** Most events kept per request; later ones are counted, not stored. */
const MAX_EVENTS = 20;
/** Upper bound for one printed line, keeping big payloads from bloating logs. */
const MAX_LINE_CHARS = 16_000;

interface LogEvent {
  level: LogLevel;
  msg: string;
  [key: string]: unknown;
}

export class RequestLog {
  readonly fields: LogFields;
  private events: LogEvent[] = [];
  private droppedEvents = 0;
  private worst: LogLevel = 'debug';
  private flushed = false;
  private kept: string | undefined;
  private readonly start = Date.now();

  constructor(
    readonly config: LogConfig,
    base: LogFields
  ) {
    this.fields = { ...base };
  }

  /** Add or overwrite context fields on the request's line. */
  set(fields: LogFields) {
    Object.assign(this.fields, fields);
    return this;
  }

  /**
   * Always print this request's line, even when it went fine (bypasses sampling). For rare
   * actions worth an audit trail: admin changes, scrape results, API key creation.
   */
  keep(reason: string) {
    this.kept = reason;
    return this;
  }

  /** Count something up, e.g. `log.count('kvReads')`. */
  count(field: string, by = 1) {
    this.fields[field] = ((this.fields[field] as number) ?? 0) + by;
    return this;
  }

  debug(msg: string, fields?: LogFields) {
    this.record('debug', msg, fields);
  }
  info(msg: string, fields?: LogFields) {
    this.record('info', msg, fields);
  }
  warn(msg: string, fields?: LogFields) {
    this.record('warn', msg, fields);
  }
  /** Record an error. `err` may be an Error (message, cause chain and trimmed stack are kept). */
  error(msg: string, err?: unknown, fields?: LogFields) {
    this.record('error', msg, { ...(err === undefined ? {} : { err: serializeError(err) }), ...fields });
  }

  private record(level: LogLevel, msg: string, fields?: LogFields) {
    if (LEVELS[level] < LEVELS[this.config.level]) return;
    if (LEVELS[level] > LEVELS[this.worst]) this.worst = level;

    const event: LogEvent = { level, msg, ...fields };

    // Work done after the line was printed (waitUntil tasks) gets its own line for warn/error
    if (this.flushed) {
      if (LEVELS[level] >= LEVELS.warn) {
        print(level, { message: msg, level, ...pick(this.fields, ['requestId', 'route', 'userId', 'kind']), late: true, ...fields });
      }
      return;
    }

    if (this.events.length < MAX_EVENTS) this.events.push(event);
    else this.droppedEvents++;
  }

  /**
   * Print the line (once). `outcome` adds final fields like status. Returns whether anything
   * was printed.
   */
  flush(outcome: LogFields = {}) {
    if (this.flushed) return false;
    this.flushed = true;
    // Kept on the log so late lines (waitUntil work) still carry route, userId, etc.
    Object.assign(this.fields, outcome);

    const durationMs = Date.now() - this.start;
    const status = (outcome.status ?? this.fields.status) as number | undefined;

    let level = this.worst;
    if (status !== undefined && status >= 500 && LEVELS[level] < LEVELS.error) level = 'error';
    if (LEVELS[level] < LEVELS.info) level = 'info';

    const slow = durationMs >= this.config.slowMs;
    const notable = LEVELS[level] >= LEVELS.warn || slow || this.kept !== undefined;
    if (!notable && Math.random() >= this.config.sampleRate) return false;

    const line: LogFields = {
      message: summary(this.fields, outcome, durationMs, this.events),
      level,
      ...this.fields,
      ...outcome,
      durationMs,
      ...(slow ? { slow: true } : {}),
      ...(this.kept ? { kept: this.kept } : {}),
      // Lets dashboards scale sampled counts back up (count * 1/sampleRate)
      ...(notable ? {} : { sampled: this.config.sampleRate }),
      ...(this.events.length ? { events: this.events } : {}),
      ...(this.droppedEvents ? { droppedEvents: this.droppedEvents } : {}),
    };

    print(level, line);
    return true;
  }
}

// ---------------------------------------------------------------------------------------------
// Current log (AsyncLocalStorage), so helpers deep in the call stack can log without threading
// the logger through every function.
// ---------------------------------------------------------------------------------------------

const storage = new AsyncLocalStorage<RequestLog>();

/** Run `fn` with `log` as the current log. */
export function withLog<T>(log: RequestLog, fn: () => T): T {
  return storage.run(log, fn);
}

/**
 * The current request's or cron run's log. Outside of one (module scope, tests) it returns a
 * fallback that prints warn/error immediately, so nothing is lost.
 */
export function getLog(): RequestLog {
  return storage.getStore() ?? fallbackLog();
}

let fallback: RequestLog | undefined;
function fallbackLog() {
  if (!fallback) {
    fallback = new RequestLog({ level: 'warn', sampleRate: 0, slowMs: Infinity }, { kind: 'unscoped' });
    fallback.flush(); // marks it flushed so each warn/error prints on its own line
  }
  return fallback;
}

/** Log settings from the env vars LOG_LEVEL, LOG_SAMPLE_RATE and LOG_SLOW_MS. */
export function logConfigFromEnv(env: {
  LOG_LEVEL?: string;
  LOG_SAMPLE_RATE?: string | number;
  LOG_SLOW_MS?: string | number;
}): LogConfig {
  const level = (env.LOG_LEVEL ?? 'info').toLowerCase() as LogLevel;
  const sampleRate = Number(env.LOG_SAMPLE_RATE ?? 1);
  const slowMs = Number(env.LOG_SLOW_MS ?? 2000);
  return {
    level: level in LEVELS ? level : 'info',
    sampleRate: Number.isFinite(sampleRate) ? Math.min(Math.max(sampleRate, 0), 1) : 1,
    slowMs: Number.isFinite(slowMs) && slowMs > 0 ? slowMs : 2000,
  };
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/**
 * An error as plain fields: its message, the cause chain (Drizzle puts the real database error,
 * e.g. "UNIQUE constraint failed", in `cause`) and the first lines of the stack.
 */
export function serializeError(err: unknown): LogFields {
  if (!(err instanceof Error)) return { message: truncate(String(err), 500) };

  const causes: string[] = [];
  let current = (err as { cause?: unknown }).cause;
  for (let depth = 0; current && depth < 5; depth++) {
    const message =
      current instanceof Error ? current.message : typeof current === 'string' ? current : '';
    if (message) causes.push(truncate(message, 500));
    current = (current as { cause?: unknown })?.cause;
  }

  return {
    name: err.name,
    // Drizzle's "Failed query" messages include every bound parameter
    message: truncate(err.message, 600),
    ...(causes.length ? { cause: causes.at(-1), causes } : {}),
    ...(err.stack ? { stack: err.stack.split('\n').slice(1, 6).map((l) => l.trim()) } : {}),
  };
}

/** The deepest cause's message, e.g. the database error behind a "Failed query". */
export function rootCause(err: unknown): string | undefined {
  const fields = serializeError(err);
  return fields.cause as string | undefined;
}

export function truncate(value: string, max: number) {
  return value.length > max ? `${value.slice(0, max)}… (${value.length} chars)` : value;
}

/** First `max` items of a list plus the total, for logging lists that can be huge. */
export function preview<T>(items: readonly T[], max = 10) {
  return items.length <= max ? items : { first: items.slice(0, max), total: items.length };
}

function pick(fields: LogFields, keys: string[]) {
  const out: LogFields = {};
  for (const key of keys) if (fields[key] !== undefined) out[key] = fields[key];
  return out;
}

function summary(fields: LogFields, outcome: LogFields, durationMs: number, events: LogEvent[]) {
  const status = outcome.status ?? fields.status;
  const head =
    fields.kind === 'request'
      ? `${fields.method} ${fields.route ?? fields.path} ${status ?? ''}`.trim()
      : `${fields.kind}${fields.cron ? ` ${fields.cron}` : ''} ${outcome.outcome ?? ''}`.trim();
  const worst = [...events].reverse().find((e) => e.level === 'error' || e.level === 'warn');
  return `${head} ${durationMs}ms${worst ? ` - ${worst.msg}` : ''}`;
}

function print(level: LogLevel, line: LogFields) {
  let text = JSON.stringify(line, jsonReplacer);
  if (text.length > MAX_LINE_CHARS) {
    // Keep the searchable top-level fields and each event's message, drop the bulk
    const { events, ...rest } = line;
    const slim = (events as LogEvent[] | undefined)?.map((e) => ({ level: e.level, msg: e.msg }));
    text = JSON.stringify({ ...rest, truncated: text.length, events: slim }, jsonReplacer);
    // Still too big: the top-level fields themselves are huge; keep only the essentials
    if (text.length > MAX_LINE_CHARS) {
      text = JSON.stringify({
        ...pick(line, ['message', 'level', 'kind', 'requestId', 'method', 'route', 'path', 'status', 'userId', 'durationMs']),
        truncated: text.length,
      });
    }
  }
  // Workers Logs takes the level from the console method and parses the JSON string into fields
  const method = level === 'debug' ? 'debug' : level === 'info' ? 'log' : level;
  console[method](text);
}

function jsonReplacer(_key: string, value: unknown) {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Error) return serializeError(value);
  if (typeof value === 'string' && value.length > 2000) return truncate(value, 2000);
  return value;
}
