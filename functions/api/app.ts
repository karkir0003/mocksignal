import { Hono } from 'hono';
import type { WorkerApiEnv } from './_shared/env';
import { onRequestPost as onSendReportPost } from './send-report';
import { healthRoutes } from './v1/health';

/**
 * Creates the Hono API application mounted under `/api`.
 */
export function createApiApp() {
  const app = new Hono<{ Bindings: WorkerApiEnv }>().basePath('/api');

  app.onError((err, c) => {
    console.error('API error:', err);
    return c.json({ error: err.message || 'Internal server error' }, 500);
  });

  app.notFound((c) => c.json({ error: 'API endpoint not found' }, 404));

  const v1 = new Hono<{ Bindings: WorkerApiEnv }>();
  v1.route('/health', healthRoutes);
  app.route('/v1', v1);

  // Legacy endpoint (scheduled for /api/v1 migration alongside #54)
  app.post('/send-report', (c) =>
    onSendReportPost({ request: c.req.raw, env: c.env })
  );

  return app;
}

export const apiApp = createApiApp();
