import type { SupabaseEnvConfig } from './env';
import { stripQuery, truncate } from './log';

export interface SupabaseUpstreamError {
  code: string | null;
  message: string | null;
}

export interface SupabaseFetchResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  /** PostgREST error details (`code`, truncated `message`) when `ok` is false. */
  error?: SupabaseUpstreamError;
}

/**
 * Reads a PostgREST error body (`{ code, message, details, hint }`) without trusting its shape.
 * Only `code` and a truncated `message` are kept; `details`/`hint` can echo row values.
 */
async function readUpstreamError(res: Response): Promise<SupabaseUpstreamError> {
  try {
    const text = await res.text();
    const parsed = JSON.parse(text) as { code?: unknown; message?: unknown };
    return {
      code: typeof parsed?.code === 'string' ? parsed.code : null,
      message: typeof parsed?.message === 'string' ? truncate(parsed.message) : null,
    };
  } catch {
    return { code: null, message: null };
  }
}

/**
 * Executes a controlled PostgREST or RPC request against Supabase with standard headers.
 */
export async function fetchSupabaseJson<T>(
  config: SupabaseEnvConfig,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<SupabaseFetchResult<T>> {
  const method = options.method ?? 'GET';
  const bearerToken = options.token || config.supabaseAnonKey;
  const headers: Record<string, string> = {
    ...options.headers,
    apikey: config.supabaseAnonKey,
    Authorization: `Bearer ${bearerToken}`,
  };

  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    serializedBody = JSON.stringify(options.body);
  }

  const res = await fetch(`${config.supabaseUrl}${path}`, {
    method,
    headers,
    body: serializedBody,
  });

  if (!res.ok) {
    const error = await readUpstreamError(res);
    // 4xx are often expected (e.g. 409 unique conflicts mapped to client errors); 5xx are not.
    const log = res.status >= 500 ? console.error : console.warn;
    log({
      event: 'supabase_error',
      method,
      path: stripQuery(path),
      status: res.status,
      code: error.code,
      message: error.message,
    });
    return {
      ok: false,
      status: res.status,
      data: null,
      error,
    };
  }

  // Functions that return nothing answer 204 with an empty body
  const data = res.status === 204 ? null : ((await res.json()) as T);
  return {
    ok: true,
    status: res.status,
    data,
  };
}