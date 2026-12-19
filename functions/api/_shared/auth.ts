import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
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

type RemoteJwks = ReturnType<typeof createRemoteJWKSet>;
const jwksCache = new Map<string, RemoteJwks>();

function getJwks(supabaseUrl: string): RemoteJwks {
  const normalizedUrl = supabaseUrl.replace(/\/+$/, '');
  const jwksUrl = `${normalizedUrl}/auth/v1/.well-known/jwks.json`;

  let jwks = jwksCache.get(jwksUrl);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(jwksUrl));
    jwksCache.set(jwksUrl, jwks);
  }
  return jwks;
}

interface VerifiedJwtIdentity {
  sub: string;
  email?: string;
}

async function verifyJwtLocally(
  token: string,
  supabaseUrl: string,
  audience = 'authenticated'
): Promise<VerifiedJwtIdentity | null> {
  const normalizedUrl = supabaseUrl.replace(/\/+$/, '');
  const jwks = getJwks(normalizedUrl);

  const { payload } = await jwtVerify(token, jwks, {
    algorithms: ['ES256'],
    issuer: `${normalizedUrl}/auth/v1`,
    audience,
  });

  const jwtPayload = payload as JWTPayload & { email?: unknown };
  if (typeof jwtPayload.sub !== 'string' || jwtPayload.sub.length === 0) {
    return null;
  }

  return {
    sub: jwtPayload.sub,
    email: typeof jwtPayload.email === 'string' ? jwtPayload.email : undefined,
  };
}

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
 * Verifies the caller's Supabase Bearer JWT locally via JWKS and loads their profile row in fail-closed manner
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
    const audience =
      (env as WorkerApiEnv & { SUPABASE_JWT_AUDIENCE?: string }).SUPABASE_JWT_AUDIENCE ??
      'authenticated';

    let identity: VerifiedJwtIdentity | null;
    try {
      identity = await verifyJwtLocally(token, config.supabaseUrl, audience);
    } catch {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized: Invalid authentication token',
      };
    }

    if (!identity) {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized: Invalid user payload',
      };
    }

    const profileRes = await fetch(
      `${config.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(identity.sub)}&select=id,email,role,created_at`,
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
          id: identity.sub,
          email: (identity.email || profile.email || '').toLowerCase().trim(),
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