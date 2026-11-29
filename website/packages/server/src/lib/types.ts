import type { Environment } from '@/env';
import type { RequestLog } from '@/lib/logger';

export interface AppBindings {
  Bindings: Environment;
  Variables: {
    user: any;
    session: any;
    /** This request's log; see src/lib/logger.ts */
    log: RequestLog;
  };
}
