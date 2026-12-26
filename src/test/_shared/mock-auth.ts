import { vi } from 'vitest';
import type { User, Session } from '@supabase/supabase-js';
import * as AuthModule from '../../contexts/AuthContext';
import { ROLE_CAPABILITIES } from '../../../functions/api/_shared/permissions';
import { NO_CAPABILITIES } from '../../lib/permissions';

type AuthValue = ReturnType<typeof AuthModule.useAuth>;
type Role = 'admin' | 'interviewer' | 'candidate';

/**
 * Builds a fully-populated `useAuth()` value for a signed-in user with the given role.
 * Pass `null` for a signed-out visitor. Any field can be overridden.
 */
export function buildAuthValue(role: Role | null, overrides: Partial<AuthValue> = {}): AuthValue {
  const email = role ? `${role}@mocksignal.local` : '';
  const signedIn = role !== null;

  return {
    user: signedIn ? ({ id: `${role}-1`, email } as User) : null,
    session: signedIn ? ({} as Session) : null,
    profile: signedIn ? { id: `${role}-1`, email, role, created_at: '' } : null,
    role,
    capabilities: role ? ROLE_CAPABILITIES[role] : NO_CAPABILITIES,
    isAdmin: role === 'admin',
    isInterviewer: role === 'interviewer',
    canGrade: role === 'admin' || role === 'interviewer',
    isLoading: false,
    isConfigured: true,
    signInWithPassword: vi.fn(),
    signInWithMagicLink: vi.fn(),
    signInWithGoogle: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
    refreshProfile: vi.fn(),
    ...overrides,
  } as AuthValue;
}

/** Spies on `useAuth` and returns the mocked value for assertions. */
export function mockAuth(role: Role | null, overrides: Partial<AuthValue> = {}): AuthValue {
  const value = buildAuthValue(role, overrides);
  vi.spyOn(AuthModule, 'useAuth').mockReturnValue(value);
  return value;
}
