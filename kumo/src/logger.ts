/**
 * Console logging with levels. Each module makes its own logger with a scope:
 *
 *   const log = createLogger('comix');
 *   log.info('Auto update queued');      // 2026-11-25 19:36:01 INFO  [comix] Auto update queued
 *
 * Levels, most to least severe: error, warn, info, debug. Only messages at or above
 * `logging.level` in config.jsonc are printed (default info). Job logs (Bull Board) are separate
 * and always written; see createJobLogger in util.ts.
 *
 * No imports, so settings.ts can configure it without an import cycle.
 */

export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

let threshold = LOG_LEVELS.indexOf('info');
let timestamps = true;

export function configureLogging(options: { level?: string; timestamps?: boolean }) {
  if (options.level !== undefined) {
    const index = LOG_LEVELS.indexOf(options.level as LogLevel);
    if (index === -1) {
      console.warn(
        `[logger] Unknown logging.level "${options.level}"; use one of ${LOG_LEVELS.join(', ')}. Using info.`
      );
      threshold = LOG_LEVELS.indexOf('info');
    } else {
      threshold = index;
    }
  }
  if (options.timestamps !== undefined) timestamps = options.timestamps;
}

/** Whether a level is printed; use it to skip building an expensive debug message. */
export function isLevelEnabled(level: LogLevel) {
  return LOG_LEVELS.indexOf(level) <= threshold;
}

const LABELS: Record<LogLevel, string> = {
  error: 'ERROR',
  warn: 'WARN ',
  info: 'INFO ',
  debug: 'DEBUG',
};

function stamp() {
  // Local time, to the second: "2026-11-25 19:36:01"
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export type Logger = Record<LogLevel, (...args: unknown[]) => void>;

/** A logger whose lines are tagged with `[scope]`. Extra arguments print like console.log's. */
export function createLogger(scope: string): Logger {
  const write = (level: LogLevel) => (...args: unknown[]) => {
    if (!isLevelEnabled(level)) return;
    const prefix = `${timestamps ? `${stamp()} ` : ''}${LABELS[level]} [${scope}]`;
    const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    out(prefix, ...args);
  };
  return { error: write('error'), warn: write('warn'), info: write('info'), debug: write('debug') };
}
