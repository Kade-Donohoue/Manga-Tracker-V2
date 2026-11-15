// Bundled by run.cjs and injected into live chapter pages. Exposes the real adapters with a
// minimal `chrome` stub so they run outside the extension.
const g = globalThis as any;
if (!g.chrome?.storage) {
  g.chrome = {
    storage: { local: { get: (_k: unknown, cb: (v: object) => void) => cb({}), set: (_v: unknown, cb?: () => void) => cb?.() } },
    runtime: { sendMessage() {} },
  };
}

import { getAdapter } from '../../src/sites';

g.__tomariTest = { getAdapter };
