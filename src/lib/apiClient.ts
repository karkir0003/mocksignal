const PROD_HOSTNAMES = new Set(['mocksignal.karkir0003.workers.dev']); 

/**
 * Allowlist to control when we send analytics events. We only send for prod because
 * in dev, we have a way to debug via the network tab
 */
export function isAnalyticsEnabled(): boolean {
  if (typeof window === 'undefined' || import.meta.env.DEV) {
    return false;
  }

  const { hostname } = window.location;
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.local')
  ) {
    return false;
  }

  return PROD_HOSTNAMES.has(hostname);
}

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
 * Queues a GA4 `api_request_timed` event via `window.gtag('event', ...)` (using the standard
 * `Arguments` dataLayer wrapper if `window.gtag` is not yet initialized) rather than pushing
 * a plain `{ event: ... }` object directly onto `window.dataLayer`.
 */
function dispatchApiTimingEvent(params: Record<string, unknown>): void {
  if (typeof window === 'undefined') {
    return;
  }

  if (!isAnalyticsEnabled()) {
    return;
  }

  if (typeof window.gtag !== 'function') {
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer?.push(arguments);
    };
  }

  window.gtag('event', 'api_request_timed', params);
}

/** Thrown when an API response is not OK, so callers can react to the status code. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(`${message}: ${status}`);
    this.name = 'ApiError';
  }
}

/**
 * Wraps `fetch()` for internal Worker API endpoints and emits an anonymized
 * `api_request_timed` GA4 event using the static route template (never tokens or PII).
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
    const serverMetrics = parseServerTiming(res.headers?.get?.('Server-Timing') ?? null);

    dispatchApiTimingEvent({
      route: routePattern,
      method,
      status: res.status,
      ok: res.ok,
      duration_ms: elapsedMs(),
      ...serverMetrics,
    });

    return res;
  } catch (err) {
    dispatchApiTimingEvent({
      route: routePattern,
      method,
      status: 0,
      ok: false,
      duration_ms: elapsedMs(),
    });
    throw err;
  }
}

/**
 * Calls an API endpoint as the signed-in user and returns its JSON.
 * If it fails, it throws an error with the message from the API.
 */
export async function requestJson<T>(
  route: string,
  url: string,
  token: string | undefined,
  init: RequestInit = {}
): Promise<T> {
  if (!token) throw new Error('Please sign in again.');
  const res = await fetchApi(route, url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || 'Something went wrong. Please try again.');
  return body;
}
