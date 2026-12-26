import type { UserCapabilities } from '../../../src/lib/permissions';
import type { UserRole } from '../../../src/types';

/**
 * What each role can do. Every endpoint enforces this, and `GET /api/v1/auth/profile` returns the
 * caller's row so the UI knows what to show. Keep it out of `src/` so the browser never decides.
 * Database access rules (RLS) are separate: a change here may also need a migration.
 */
export const ROLE_CAPABILITIES: Record<UserRole, UserCapabilities> = {
  admin: { canGrade: true, canManageQuestions: true, canManageRubrics: true },
  interviewer: { canGrade: true, canManageQuestions: false, canManageRubrics: false },
  candidate: { canGrade: false, canManageQuestions: false, canManageRubrics: false },
};
