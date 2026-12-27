import { Hono } from 'hono';
import { timing } from 'hono/timing';
import type { WorkerApiEnv } from './_shared/env';
import { logError } from './_shared/log';
import { authRoutes } from './v1/auth';
import { healthRoutes } from './v1/health';
import { historyRoutes } from './v1/history';
import { reportsRoutes } from './v1/reports';
import { scorecardRoutes } from './v1/scorecards';
import { rubricRoutes } from './v1/rubric';
import { evaluationsRoutes } from './v1/evaluations';
import { interviewTypesRoutes } from './v1/interviewTypes';
import { questionsRoutes } from './v1/questions';
import { usersRoutes } from './v1/users';
import { interviewersRoutes } from './v1/interviewers';

/**
 * Creates the Hono API application mounted under `/api`.
 */
export function createApiApp() {
  const app = new Hono<{ Bindings: WorkerApiEnv }>().basePath('/api');

  app.use('*', timing());

  app.onError((err, c) => {
    logError('unhandled', err, c);
    // Never echo err.message: unexpected exceptions can carry upstream/internal detail.
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.notFound((c) => c.json({ error: 'API endpoint not found' }, 404));

  const v1 = new Hono<{ Bindings: WorkerApiEnv }>();
  v1.route('/health', healthRoutes);
  v1.route('/auth', authRoutes);
  v1.route('/history', historyRoutes);
  v1.route('/scorecards', scorecardRoutes);
  v1.route('/reports', reportsRoutes);
  v1.route('/rubrics', rubricRoutes);
  v1.route('/evaluations', evaluationsRoutes);
  v1.route('/interview-types', interviewTypesRoutes);
  v1.route('/questions', questionsRoutes);
  v1.route('/users', usersRoutes);
  v1.route('/interviewers', interviewersRoutes);
  app.route('/v1', v1);

  return app;
}

export const apiApp = createApiApp();
