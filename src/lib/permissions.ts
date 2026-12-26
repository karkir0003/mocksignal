/** What the signed-in user may do. The API decides this and returns it with the profile. */
export interface UserCapabilities {
  canGrade: boolean;
  canManageQuestions: boolean;
  canManageRubrics: boolean;
  canManageRoles: boolean;
}

/** Used while signed out or before the profile has loaded. */
export const NO_CAPABILITIES: UserCapabilities = {
  canGrade: false,
  canManageQuestions: false,
  canManageRubrics: false,
  canManageRoles: false,
};
