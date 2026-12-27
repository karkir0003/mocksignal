import type { UserSummary } from '../types';

export type UserActionId = 'approve' | 'deny' | 'make_interviewer' | 'demote' | 'reinstate';

export interface UserAction {
  id: UserActionId;
  label: string;
  loadingLabel: string;
  variant: 'primary' | 'danger';
  /** Explains what will happen, shown before the admin confirms. */
  describe: (name: string) => string;
  doneTitle: string;
  /** Common reasons to pick from. The admin can always write their own instead. */
  commonReasons?: string[];
  /** Actions that give access need a verified email. */
  needsVerifiedEmail: boolean;
  /** Applications are reviewed by decision; other changes set the role directly. */
  change: { decision: 'approved' | 'denied' } | { role: 'interviewer' | 'candidate' };
}

export const USER_ACTIONS: Record<UserActionId, UserAction> = {
  approve: {
    id: 'approve',
    label: 'Approve',
    loadingLabel: 'Approving...',
    variant: 'primary',
    describe: (name) => `${name} will be able to grade interviews, and will get an email.`,
    doneTitle: 'Application approved',
    needsVerifiedEmail: true,
    change: { decision: 'approved' },
  },
  deny: {
    id: 'deny',
    label: 'Deny',
    loadingLabel: 'Denying...',
    variant: 'danger',
    describe: (name) => `${name} will get an email that includes the reason you write here.`,
    doneTitle: 'Application denied',
    needsVerifiedEmail: false,
    change: { decision: 'denied' },
  },
  make_interviewer: {
    id: 'make_interviewer',
    label: 'Make Interviewer',
    loadingLabel: 'Saving...',
    variant: 'primary',
    describe: (name) => `${name} will be able to grade interviews, and will get an email.`,
    doneTitle: 'Interviewer added',
    needsVerifiedEmail: true,
    change: { role: 'interviewer' },
  },
  demote: {
    id: 'demote',
    label: 'Demote',
    loadingLabel: 'Demoting...',
    variant: 'danger',
    describe: (name) =>
      `${name} will lose access to grading right away, and will get an email without the reason. Their past scorecards are kept.`,
    doneTitle: 'Interviewer access removed',
    needsVerifiedEmail: false,
    change: { role: 'candidate' },
  },
  reinstate: {
    id: 'reinstate',
    label: 'Reinstate',
    loadingLabel: 'Reinstating...',
    variant: 'primary',
    describe: (name) => `${name} will be able to grade interviews, and will get an email.`,
    doneTitle: 'Interviewer reinstated',
    commonReasons: [
      'Denied by mistake',
      'Recommended by someone we trust',
      'Resolution by email',
    ],
    needsVerifiedEmail: true,
    change: { decision: 'approved' },
  },
};

/** The actions an admin can take on a user. The role comes first, because it decides access. */
export function getUserActions({ role, interviewer }: UserSummary): UserAction[] {
  if (role === 'admin') return [];
  if (role === 'interviewer') return [USER_ACTIONS.demote];
  switch (interviewer?.status) {
    case 'pending':
      return [USER_ACTIONS.approve, USER_ACTIONS.deny];
    case 'denied':
    case 'revoked':
      return [USER_ACTIONS.reinstate];
    default:
      return [USER_ACTIONS.make_interviewer];
  }
}
