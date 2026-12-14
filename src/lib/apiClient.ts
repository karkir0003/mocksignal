import { trackEvent } from './analytics';

/**
 * Extracts numeric `dur` timings (in ms) from an HTTP `Server-Timing` header.
 * Maps `total` -> `server_ms` and named timers -> `<name>_ms`.
 */
export function parseServerTiming(header: string | null): Record<string, number> {
  if (!header) {
    return {};
  }

  const metrics: Record<string, number> = {};
  for (const entry of header.split(',')) {
    const parts = entry
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0) continue;

    const rawName = parts[0].toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const durPart = parts.find((part) => part.startsWith('dur='));
    if (!durPart) continue;

    const value = Number.parseFloat(durPart.slice('dur='.length));
    if (!Number.isFinite(value)) continue;

    const key = rawName === 'total' ? 'server_ms' : `${rawName}_ms`;
    metrics[key] = Math.round(value * 10) / 10;
  }

  return metrics;
}

/**
 * Wraps `fetch()` for internal Worker API endpoints and emits an anonymized
 * `api_request_timed` GA4/GTM event using the static route template (never tokens or PII).
 *
 * All emitted timing fields (`duration_ms`, `server_ms`, `<timer>_ms`) are in milliseconds (ms),
 * where `duration_ms - server_ms` approximates browser-to-edge network latency.
 */
export async function fetchApi(
  routePattern: string,
  url: string,
  init?: RequestInit
): Promise<Response> {
  const method = (init?.method || 'GET').toUpperCase();
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const elapsedMs = () =>
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start);

  try {
    const res = init ? await fetch(url, init) : await fetch(url);
    const serverMetrics = parseServerTiming(res.headers.get('Server-Timing'));

    trackEvent('api_request_timed', {
      endpoint: routePattern,
      method,
      status: res.status,
      ok: res.ok,
      duration_ms: elapsedMs(),
      ...serverMetrics,
    });

    return res;
  } catch (err) {
    trackEvent('api_request_timed', {
      endpoint: routePattern,
      method,
      status: 0,
      ok: false,
      duration_ms: elapsedMs(),
    });
    throw err;
  }
}
