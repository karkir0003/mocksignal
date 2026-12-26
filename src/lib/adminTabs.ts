import { BookOpen, ClipboardCheck, Sliders, type LucideIcon } from 'lucide-react';
import type { UserCapabilities } from './permissions';

export type AdminTabId = 'grade' | 'questions' | 'rubrics';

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

/** Tabs on `/admin`, used by both the navbar and the page. The first one is the default. */
export const ADMIN_TABS: AdminTab[] = [
  {
    id: 'grade',
    requires: 'canGrade',
    path: '/admin',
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
    path: '/admin?tab=questions',
    icon: BookOpen,
    navLabel: 'Question Bank',
    label: 'Question Bank',
    heading: 'Question Bank',
    description: 'Manage reusable focus questions and prompts across technical interview tracks.',
  },
  {
    id: 'rubrics',
    requires: 'canManageRubrics',
    path: '/admin?tab=rubrics',
    icon: Sliders,
    navLabel: 'Rubrics',
    label: 'Manage Rubrics',
    heading: 'Rubric Calibration Studio',
    description: 'Customize evaluation axes and calibrated 1–5 scale descriptions for interview tracks.',
  },
];

export function getPermittedTabs(capabilities: UserCapabilities): AdminTab[] {
  return ADMIN_TABS.filter((tab) => capabilities[tab.requires]);
}

/** The tab named by `?tab=`, or the default tab when it is missing or unknown. */
export function getRequestedTab(searchParams: URLSearchParams): AdminTab {
  return ADMIN_TABS.find((tab) => tab.id === searchParams.get('tab')) ?? ADMIN_TABS[0];
}
