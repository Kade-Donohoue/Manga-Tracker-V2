import { z } from 'zod';

const EnvSchema = z.object({
  VITE_IMG_URL: z.string(),
  NODE_ENV: z.string().default('development'),
  /** "dev" or "production"; set per environment in wrangler.jsonc */
  ENVIRONMENT: z.string().default('dev'),
  /** Logging (see src/lib/logger.ts). Set in wrangler.jsonc vars. */
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  LOG_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(1),
  LOG_SLOW_MS: z.coerce.number().positive().default(2000),
  GOOGLE_CLIENT_ID: z.string(),
  GOOGLE_CLIENT_SECRET: z.string(),
  TWITTER_CLIENT_ID: z.string(),
  TWITTER_CLIENT_SECRET: z.string(),
  DISCORD_CLIENT_ID: z.string(),
  DISCORD_CLIENT_SECRET: z.string(),
  BETTER_AUTH_SECRET: z.string(),
  BETTER_AUTH_URL: z.url(),
  BETTER_AUTH_PATH: z.string(),
  BETTER_AUTH_ADMIN_USER_ID: z.string(),
  REDIRECT_URI: z.url(),
  /** URL of Kumo, the scraping server. Older name: PUPPETEER_SERVER (still accepted). */
  KUMO_URL: z.url(),
  /**
   * Bearer token for Kumo; must match its server.password. Use a long random value.
   * Older name: SERVER_PASSWORD (still accepted).
   */
  KUMO_PASSWORD: z.string().min(1),
  /**
   * Cloudflare Access service token, for Kumo behind a Cloudflare Tunnel + Access application.
   * Leave both unset when it's reached directly.
   */
  CF_ACCESS_CLIENT_ID: z.string().optional(),
  CF_ACCESS_CLIENT_SECRET: z.string().optional(),
  TRUSTED_ORIGINS: z
    .string()
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
    .pipe(z.array(z.url())),
  AWS_SECRET_ACCESS_KEY: z.string(),
  AWS_ACCESS_KEY_ID: z.string(),
  SES_FROM: z.email(),
  AWS_REGION: z.string(),
  VAPID_SUBJECT: z.string(),
  VITE_VAPID_PUBLIC_KEY: z.string(),
  VAPID_PRIVATE_KEY: z.string(),
  /**
   * Latest Chrome Web Store version of the extension, for the site's "update available" notice.
   * Set in wrangler.jsonc vars after a store release goes live. Firefox's comes from its
   * updates.json in R2 (see routes/api/extension.routes.ts).
   */
  EXTENSION_CHROME_VERSION: z.string().optional(),
});

export const BindingsSchema = {
  DB: undefined as unknown as D1Database,
  IMG: undefined as unknown as R2Bucket,
  KV: undefined as unknown as KVNamespace,
};

export type Environment = z.infer<typeof EnvSchema> & typeof BindingsSchema;

/** Old env var names, still read when the new one isn't set */
const RENAMED_VARS = { KUMO_URL: 'PUPPETEER_SERVER', KUMO_PASSWORD: 'SERVER_PASSWORD' } as const;

/**
 * Validate string env vars (but keep bindings as-is).
 */
export function createEnv(env: Record<string, unknown>): Environment {
  const withRenames = { ...env };
  for (const [name, oldName] of Object.entries(RENAMED_VARS)) withRenames[name] ??= env[oldName];
  const parsed = EnvSchema.safeParse(withRenames);

  if (!parsed.success) {
    const tree = z.treeifyError(parsed.error);
    const props = tree.properties ?? {};

    const msgLines: string[] = [];

    for (const [key, val] of Object.entries(props)) {
      const errors = Array.isArray(val.errors) ? val.errors : ['Unknown error'];

      msgLines.push(`${key}: ${errors.join(', ')}`);
    }

    const msg = `Invalid environment variables:\n${msgLines.join('\n')}`;

    throw new Error(msg);
  }

  return {
    ...parsed.data,
    DB: env.DB as D1Database,
    IMG: env.IMG as R2Bucket,
    KV: env.KV as KVNamespace,
  };
}
