/**
 * Environment bindings shared by Worker API routes.
 */
export interface WorkerApiEnv {
  VITE_SUPABASE_URL?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  APP_URL?: string;
  VITE_APP_URL?: string;
  /** Emails are simulated when this is not set. */
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  /** Where replies to interviewer emails go. */
  VITE_SUPPORT_EMAIL?: string;
}

export interface SupabaseEnvConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

/**
 * The site address to use for links in emails.
 */
export function getAppOrigin(env: WorkerApiEnv, requestUrl: string): string {
  return env.VITE_APP_URL || env.APP_URL || new URL(requestUrl).origin;
}

/**
 * Resolves the Supabase URL and anon/publishable key from Worker or Vite environment bindings.
 */
export function getSupabaseConfig(env: WorkerApiEnv): SupabaseEnvConfig | null {
  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseAnonKey = (
    env.SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    env.SUPABASE_PUBLISHABLE_KEY ||
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();

  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  return { supabaseUrl, supabaseAnonKey };
}
