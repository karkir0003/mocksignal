import type { ExecutionContext } from 'hono';
import { apiApp } from '../functions/api/app';
import type { WorkerApiEnv } from '../functions/api/_shared/env';

interface WorkerEnv extends WorkerApiEnv {
  ASSETS: {
    fetch: (request: Request) => Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      return apiApp.fetch(request, env, ctx);
    }

    // Serve static assets with single-page-application fallback (to dist/index.html)
    return env.ASSETS.fetch(request);
  },
};
