import { Hono } from 'hono';
import { timing } from 'hono/timing';
import type { WorkerApiEnv } from './_shared/env';
import { onRequestPost as onSendReportPost } from './send-report';
import { authRoutes } from './v1/auth';
import { healthRoutes } from './v1/health';
import { scorecardRoutes } from './v1/scorecards';

/**
 * Creates the Hono API application mounted under `/api`.
 */
export function createApiApp() {
  const app = new Hono<{ Bindings: WorkerApiEnv }>().basePath('/api');

  app.use('*', timing());

  app.onError((err, c) => {
    console.error('API error:', err);
    return c.json({ error: err.message || 'Internal server error' }, 500);
  });

  app.notFound((c) => c.json({ error: 'API endpoint not found' }, 404));

  const v1 = new Hono<{ Bindings: WorkerApiEnv }>();
  v1.route('/health', healthRoutes);
  v1.route('/auth', authRoutes);
  v1.route('/scorecards', scorecardRoutes);
  app.route('/v1', v1);

  // Scheduled for /api/v1 migration
  app.post('/send-report', (c) =>
    onSendReportPost({ request: c.req.raw, env: c.env })
  );

  return app;
}

export const apiApp = createApiApp();
