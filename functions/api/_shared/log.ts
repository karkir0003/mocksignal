/**
 * Minimal structured logging for the Worker API.
 *
 * Logs land in Cloudflare Workers Logs (see `observability` in wrangler.json), which
 * groups every line from one invocation together, so no request IDs are attached.
 *
 * Never pass tokens, headers, emails, request/response bodies or query strings here.
 */

import type { Context } from 'hono';
import { routePath } from 'hono/route';

const MAX_MESSAGE_LENGTH = 200;
const MAX_STACK_LINES = 5;

/** Truncates free-form upstream/exception text so a single log line stays small. */
export function truncate(value: string, max = MAX_MESSAGE_LENGTH): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** Strips the query string (which can carry IDs or search text) from a URL or path. */
export function stripQuery(pathOrUrl: string): string {
  const idx = pathOrUrl.indexOf('?');
  return idx === -1 ? pathOrUrl : pathOrUrl.slice(0, idx);
}

/** Reads the matched route pattern (e.g. `/api/v1/questions/:id`), never the concrete URL. */
function safeRoutePath(c: Context): string | undefined {
  try {
    return routePath(c) || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Logs an unexpected exception that is about to become a generic 5xx response.
 *
 * @param scope Stable dotted identifier for the failing operation, e.g. `questions.update`.
 * @param err The caught value.
 * @param c Optional Hono context; only the method and route pattern (e.g. `/api/v1/questions/:id`)
 *   are read, never the concrete URL.
 */
export function logError(scope: string, err: unknown, c?: Context): void {
  const error =
    err instanceof Error
      ? {
          name: err.name,
          message: truncate(err.message),
          stack: err.stack?.split('\n').slice(0, MAX_STACK_LINES).join('\n'),
        }
      : { name: 'NonError', message: truncate(String(err)) };

  console.error({
    event: 'api_error',
    scope,
    ...(c ? { method: c.req.method, route: safeRoutePath(c) } : {}),
    error,
  });
}
