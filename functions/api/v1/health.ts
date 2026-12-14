import { Hono } from 'hono';
import type { WorkerApiEnv } from '../_shared/env';

export const healthRoutes = new Hono<{ Bindings: WorkerApiEnv }>();

healthRoutes.get('/', (c) =>
  c.json({
    ok: true,
    service: 'mocksignal-api',
    version: 'v1',
  })
);
