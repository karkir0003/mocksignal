import { createMiddleware } from 'hono/factory';
import { wrapTime } from 'hono/timing';
import type { Profile, UserRole } from '../../../src/types';
import { getSupabaseConfig, type WorkerApiEnv } from './env';

export interface UserCapabilities {
  canGrade: boolean;
  canManageQuestions: boolean;
  canManageRubrics: boolean;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
}

export interface AuthenticatedContext {
  token: string;
  user: AuthenticatedUser;
  profile: Profile;
  capabilities: UserCapabilities;
}

export interface WorkerHonoEnv {
  Bindings: WorkerApiEnv;
  Variables: {
    auth: AuthenticatedContext;
  };
}

export type AuthVerificationResult =
  | { ok: true; context: AuthenticatedContext }
  | { ok: false; status: 401 | 403 | 500 | 502; error: string };

const VALID_ROLES: ReadonlySet<string> = new Set(['admin', 'interviewer', 'candidate']);

/**
 * Computes tiered role capabilities (ADMIN > INTERVIEWER > CANDIDATE).
 */
export function computeCapabilities(role: UserRole): UserCapabilities {
  return {
    canGrade: role === 'admin' || role === 'interviewer',
    canManageQuestions: role === 'admin',
    canManageRubrics: role === 'admin',
  };
}

/**
 * Verifies the caller's Supabase Bearer JWT and loads their profile row fail-closed.
 */
export async function verifyBearerAuth(
  request: Request,
  env: WorkerApiEnv
): Promise<AuthVerificationResult> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'Missing or invalid Authorization header',
    };
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: 'Missing Bearer token',
    };
  }

  const config = getSupabaseConfig(env);
  if (!config) {
    return {
      ok: false,
      status: 500,
      error: 'Internal server error',
    };
  }

  try {
    const userRes = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: config.supabaseAnonKey,
      },
    });

    if (!userRes.ok) {
      if (userRes.status === 401) {
        return {
          ok: false,
          status: 401,
          error: 'Unauthorized: invalid Supabase token',
        };
      }
      if (userRes.status === 403) {
        return {
          ok: false,
          status: 403,
          error: 'Forbidden: user account is not permitted',
        };
      }
      return {
        ok: false,
        status: 502,
        error: 'Upstream authentication service error',
      };
    }

    const userData = (await userRes.json()) as { id?: string; email?: string };
    if (!userData?.id) {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized: invalid user payload',
      };
    }

    const profileRes = await fetch(
      `${config.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userData.id)}&select=id,email,role,created_at`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: config.supabaseAnonKey,
        },
      }
    );

    if (!profileRes.ok) {
      return {
        ok: false,
        status: 502,
        error: 'Failed to verify caller profile',
      };
    }

    const profiles = (await profileRes.json()) as Profile[];
    if (!Array.isArray(profiles) || profiles.length === 0) {
      return {
        ok: false,
        status: 403,
        error: 'Forbidden: user profile not found',
      };
    }

    const profile = profiles[0];
    if (!VALID_ROLES.has(profile.role)) {
      return {
        ok: false,
        status: 403,
        error: 'Forbidden: caller role is not authorized',
      };
    }

    return {
      ok: true,
      context: {
        token,
        user: {
          id: userData.id,
          email: (userData.email || profile.email || '').toLowerCase().trim(),
        },
        profile,
        capabilities: computeCapabilities(profile.role),
      },
    };
  } catch {
    return {
      ok: false,
      status: 500,
      error: 'Authentication verification failed',
    };
  }
}

/**
 * Hono middleware enforcing a verified Supabase JWT and profile lookup.
 */
export const requireAuth = createMiddleware<WorkerHonoEnv>(async (c, next) => {
  const result = await wrapTime(
    c,
    'auth_verify',
    verifyBearerAuth(c.req.raw, c.env),
    'Bearer JWT & profile'
  );
  if (!result.ok) {
    if (result.status === 401) {
      c.header('WWW-Authenticate', 'Bearer');
    }
    return c.json({ error: result.error }, result.status);
  }

  c.set('auth', result.context);
  await next();
});
