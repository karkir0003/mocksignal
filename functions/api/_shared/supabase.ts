import type { SupabaseEnvConfig } from './env';

export interface SupabaseFetchResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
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
    return {
      ok: false,
      status: res.status,
      data: null,
    };
  }

  const data = (await res.json()) as T;
  return {
    ok: true,
    status: res.status,
    data,
  };
}