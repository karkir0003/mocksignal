import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';

export interface SyntheticJwksFixture {
  supabaseUrl: string;
  jwksUrl: string;
  kid: string;
  publicJwk: JWK;
  privateKey: CryptoKey;
  signBearerToken: (claims?: {
    sub?: string;
    email?: string;
    role?: 'admin' | 'interviewer' | 'candidate';
    aud?: string;
    iss?: string;
    exp?: string | number;
    kid?: string;
  }) => Promise<string>;
}

let counter = 0;

/**
 * Generates an isolated synthetic P-256 (ES256) keypair and unique Supabase URL
 * so module-level jwksCache in functions/api/_shared/auth.ts never collides across suites.
 */
export async function createSyntheticJwksFixture(
  kid = 'synthetic-p256-1'
): Promise<SyntheticJwksFixture> {
  counter += 1;
  const supabaseUrl = `https://test-${counter}.supabase.co`;
  const jwksUrl = `${supabaseUrl}/auth/v1/.well-known/jwks.json`;

  const { privateKey, publicKey } = await generateKeyPair('ES256', { crv: 'P-256' });
  const publicJwk = await exportJWK(publicKey);
  publicJwk.kid = kid;
  publicJwk.alg = 'ES256';
  publicJwk.use = 'sig';

  return {
    supabaseUrl,
    jwksUrl,
    kid,
    publicJwk,
    privateKey,
    async signBearerToken(claims = {}) {
      const token = await new SignJWT({
        email: claims.email ?? `synthetic-${counter}@example.invalid`,
        role: claims.role ?? 'authenticated',
      })
        .setProtectedHeader({ alg: 'ES256', kid: claims.kid ?? kid })
        .setSubject(claims.sub ?? `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`)
        .setAudience(claims.aud ?? 'authenticated')
        .setIssuer(claims.iss ?? `${supabaseUrl}/auth/v1`)
        .setIssuedAt()
        .setExpirationTime(claims.exp ?? '15m')
        .sign(privateKey);

      return `Bearer ${token}`;
    },
  };
}

export function jwksJsonResponse(fixture: SyntheticJwksFixture): Response {
  return new Response(JSON.stringify({ keys: [fixture.publicJwk] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}