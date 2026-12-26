import type { UserCapabilities } from '../../../src/lib/permissions';
import type { UserRole } from '../../../src/types';

/**
 * What each role can do. Every endpoint enforces this, and `GET /api/v1/auth/profile` returns the
 * caller's row so the UI knows what to show. Keep it out of `src/` so the browser never decides.
 * Database access rules may need to update if this is altered.
 * 
 * Principle:
 * - Admins: Anyone who is a contributor to the MockSignal platform itself. Admins control the quality of question base + interview feedback
 * 
 * - Interviewer: Anyone who has interviewed a candidate. Interviewers generally use MockSignal to fill out the standardized feedback by interview type for 
 * their candidates. 
 * 
 * - Candidate: Anyone who have been interviewed and generally use MockSignal to view their past scorecards. A user can view individual scorecards via a public link, but if they want to see
 * all scorecards, then signup as a candidate is required
 * 
 * NOTE: A user can be BOTH and interviewer and candidate!
 * 
 * 
 * What do the privileges mean:
 * - Can Grade: Is the user authorized to submit evaluations?
 * - Can Manage Questions: Is the user authorized to control the question bank?
 * - Can Manage Rubrics: Is the user able to enhance the rubric for a given interview type(s)? 
 * - Can Manage Roles: Is the user authorized to make someone an interviewer or a candidate?
 */
export const ROLE_CAPABILITIES: Record<UserRole, UserCapabilities> = {
  admin: {
    canGrade: true,
    canManageQuestions: true,
    canManageRubrics: true,
    canManageRoles: true,
  },
  interviewer: {
    canGrade: true,
    canManageQuestions: false,
    canManageRubrics: false,
    canManageRoles: false,
  },
  candidate: {
    canGrade: false,
    canManageQuestions: false,
    canManageRubrics: false,
    canManageRoles: false,
  },
};
