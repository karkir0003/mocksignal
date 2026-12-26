import type { UserRole } from '../types';

export interface UserCapabilities {
  canGrade: boolean;
  canManageQuestions: boolean;
  canManageRubrics: boolean;
}

/**
 * What each role can do. The API enforces this table and returns the caller's row from
 * `GET /api/v1/auth/profile`, which the UI uses to decide what to show.
 * Database access rules (RLS) are separate: a change here may also need a migration.
 */
export const ROLE_CAPABILITIES: Record<UserRole, UserCapabilities> = {
  admin: { canGrade: true, canManageQuestions: true, canManageRubrics: true },
  interviewer: { canGrade: true, canManageQuestions: false, canManageRubrics: false },
  candidate: { canGrade: false, canManageQuestions: false, canManageRubrics: false },
};

/** Used while signed out or before the profile has loaded. */
export const NO_CAPABILITIES: UserCapabilities = {
  canGrade: false,
  canManageQuestions: false,
  canManageRubrics: false,
};
