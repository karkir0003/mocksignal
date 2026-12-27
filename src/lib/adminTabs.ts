import { BookOpen, ClipboardCheck, Sliders, Users, type LucideIcon } from 'lucide-react';
import { matchPath } from 'react-router-dom';
import type { UserCapabilities } from './permissions';

export type AdminTabId = 'grade' | 'questions' | 'rubrics' | 'users';

interface AdminTab {
  id: AdminTabId;
  /** The tab is only shown to, and can only be opened by, users with this permission. */
  requires: keyof UserCapabilities;
  path: string;
  icon: LucideIcon;
  navLabel: string;
  label: string;
  heading: string;
  description: string;
}

/** Pages that share `AdminDashboardPage`, used by the routes, navbar and page. The first is the default. */
export const ADMIN_TABS: AdminTab[] = [
  {
    id: 'grade',
    requires: 'canGrade',
    path: '/grade',
    icon: ClipboardCheck,
    navLabel: 'Grade Interview',
    label: 'Grade Interview',
    heading: 'Grade Mock Interview',
    description:
      'Evaluate candidate performance against calibrated 1-5 rubrics and publish shareable scorecards.',
  },
  {
    id: 'questions',
    requires: 'canManageQuestions',
    path: '/questions',
    icon: BookOpen,
    navLabel: 'Question Bank',
    label: 'Question Bank',
    heading: 'Question Bank',
    description: 'Manage reusable focus questions and prompts across technical interview tracks.',
  },
  {
    id: 'rubrics',
    requires: 'canManageRubrics',
    path: '/rubrics',
    icon: Sliders,
    navLabel: 'Rubrics',
    label: 'Manage Rubrics',
    heading: 'Rubric Calibration Studio',
    description: 'Customize evaluation axes and calibrated 1–5 scale descriptions for interview tracks.',
  },
  {
    id: 'users',
    requires: 'canManageRoles',
    path: '/users',
    icon: Users,
    navLabel: 'Users',
    label: 'Users',
    heading: 'Users',
    description: 'Review interviewer applications and manage who can run mock interviews.',
  },
];

export function getPermittedTabs(capabilities: UserCapabilities): AdminTab[] {
  return ADMIN_TABS.filter((tab) => capabilities[tab.requires]);
}

/** `matchPath` follows the router's rules, so `/questions/` also matches. */
export function findTabByPath(pathname: string): AdminTab | undefined {
  return ADMIN_TABS.find((tab) => matchPath(tab.path, pathname));
}
