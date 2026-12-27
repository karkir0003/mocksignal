import { useState, useEffect, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import {
  InterviewType,
  RubricCriterion,
  Question,
  AdminPastEvaluation,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/common/Toast';
import { trackEvent } from '../lib/analytics';
import { ADMIN_TABS, findTabByPath } from '../lib/adminTabs';
import { Loader2, Lock } from 'lucide-react';
import { GradingFormTab } from '../components/admin/GradingFormTab';
import { QuestionBankTab } from '../components/admin/QuestionBankTab';
import { RubricStudioTab } from '../components/admin/RubricStudioTab';
import { UsersTab } from '../components/admin/UsersTab';
import { ApiError, fetchApi } from '../lib/apiClient';

const RECENT_EVALUATIONS_LIMIT = 30;

async function fetchRecentEvaluations(): Promise<AdminPastEvaluation[]> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
  }

  const endpoint = `/api/v1/evaluations?limit=${RECENT_EVALUATIONS_LIMIT}&offset=0`;
  const res = await fetchApi(endpoint, endpoint, { headers });

  if (!res.ok) {
    throw new ApiError('Failed to load recent evaluations', res.status);
  }

  const data = (await res.json()) as { evaluations?: AdminPastEvaluation[] };
  return Array.isArray(data.evaluations) ? data.evaluations : [];
}

async function fetchInterviewTypes(): Promise<InterviewType[]> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
  }

  const res = await fetchApi('/api/v1/interview-types', '/api/v1/interview-types', { headers });
  if (!res.ok) {
    throw new ApiError('Failed to load interview types', res.status);
  }

  const data = (await res.json()) as { interview_types?: InterviewType[] };
  return Array.isArray(data.interview_types) ? data.interview_types : [];
}

async function fetchActiveQuestions(): Promise<Question[]> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`;
  }

  const res = await fetchApi('/api/v1/questions', '/api/v1/questions', { headers });
  if (!res.ok) {
    throw new ApiError('Failed to load questions', res.status);
  }

  const data = (await res.json()) as { questions?: Question[] };
  return Array.isArray(data.questions) ? data.questions : [];
}

async function fetchAllActiveCriteria(
  interviewTypes: InterviewType[]
): Promise<RubricCriterion[]> {
  const results = await Promise.all(
    interviewTypes.map(async (type) => {
      const url = `/api/v1/rubrics/${encodeURIComponent(type.id)}?active=true`;
      const res = await fetchApi('/api/v1/rubrics/:interview_type_id', url, {
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new ApiError(`Failed to load rubric criteria for ${type.name}`, res.status);
      }
      const data = (await res.json()) as { criteria?: RubricCriterion[] };
      return Array.isArray(data.criteria) ? data.criteria : [];
    })
  );

  return results.flat();
}


export function AdminDashboardPage() {
  const { capabilities } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const requestedTab = findTabByPath(pathname) ?? ADMIN_TABS[0];
  const isTabPermitted = capabilities[requestedTab.requires];
  // StaffRoute already requires canGrade, so the default tab is always permitted here
  const currentTab = isTabPermitted ? requestedTab : ADMIN_TABS[0];
  const activeTab = currentTab.id;

  const { success, error: showError } = useToast();

  // Reference data from database
  const [interviewTypes, setInterviewTypes] = useState<InterviewType[]>([]);
  const [allCriteria, setAllCriteria] = useState<RubricCriterion[]>([]);
  const [allQuestions, setAllQuestions] = useState<Question[]>([]);
  const [pastEvaluations, setPastEvaluations] = useState<AdminPastEvaluation[]>([]);
  const [isLoadingRefData, setIsLoadingRefData] = useState(true);
  const [isForbidden, setIsForbidden] = useState(false);
  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);

  // Fetch initial reference data
  const fetchReferenceData = useCallback(async () => {
    try {
      setIsLoadingRefData(true);

      const [types, questions, recentEvals] = await Promise.all([
        fetchInterviewTypes(),
        fetchActiveQuestions(),
        fetchRecentEvaluations(),
      ]);
      
      const criteria = await fetchAllActiveCriteria(types);

      setInterviewTypes(types);
      setAllCriteria(criteria);
      setAllQuestions(questions);
      setPastEvaluations(recentEvals);
      setIsForbidden(false);
    } catch (err: unknown) {
      const e = err as Error;
      console.error('Failed to load admin reference data:', e);
      if (e instanceof ApiError && e.status === 403) {
        setIsForbidden(true);
        return;
      }
      showError('Failed to load initial data', e.message);
    } finally {
      setIsLoadingRefData(false);
    }
  }, [showError]);

  // Unlike fetchReferenceData, this never shows the page loader, which would unmount the grading form
  const refreshQuestions = useCallback(async () => {
    try {
      setAllQuestions(await fetchActiveQuestions());
    } catch (err: unknown) {
      console.error('Failed to refresh questions:', err);
    }
  }, []);

  useEffect(() => {
    document.title = `${currentTab.label} — MockSignal`;
  }, [currentTab.label]);

  // Redirect users away from pages they don't have permission to open
  useEffect(() => {
    if (!isTabPermitted && !isLoadingRefData) {
      showError('Restricted Access', `You don't have permission to open ${requestedTab.label}.`);
      navigate(ADMIN_TABS[0].path, { replace: true });
    }
  }, [isTabPermitted, requestedTab.label, isLoadingRefData, showError, navigate]);

  useEffect(() => {
    fetchReferenceData();
  }, [fetchReferenceData]);

  const copyPastLink = (token: string, id: string, trackName?: string) => {
    const url = `${window.location.origin}/r/${token}`;
    navigator.clipboard.writeText(url);
    setCopiedTokenId(id);
    trackEvent('admin_scorecard_link_copied', {
      evaluation_id: id,
      track: trackName,
    });
    success('Link Copied!', 'Scorecard URL copied to clipboard.');
    setTimeout(() => setCopiedTokenId(null), 2500);
  };

  if (isLoadingRefData) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        <p className="text-sm font-medium text-slate-500">Loading interview rubrics and questions...</p>
      </div>
    );
  }

  if (isForbidden) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3 px-4 text-center">
        <Lock className="h-8 w-8 text-slate-400" />
        <h1 className="text-xl font-bold text-slate-900">You don't have permission to view this</h1>
        <p className="text-sm text-slate-600">Ask an admin if you think you should have access.</p>
        <Link to="/history" className="text-sm font-semibold text-blue-600 hover:text-blue-700">
          Go to My Sessions
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-10">
      <div className="pb-6 border-b border-slate-200">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          {currentTab.heading}
        </h1>
        <p className="text-sm text-slate-600 mt-1">{currentTab.description}</p>
      </div>

      {/* Tab Panels */}
      {activeTab === 'grade' && (
        <GradingFormTab
          interviewTypes={interviewTypes}
          allQuestions={allQuestions}
          pastEvaluations={pastEvaluations}
          setAllQuestions={setAllQuestions}
          onEvaluationPublished={fetchReferenceData}
          onRefreshQuestions={refreshQuestions}
          canSaveToBank={capabilities.canManageQuestions}
          copyPastLink={copyPastLink}
          copiedTokenId={copiedTokenId}
        />
      )}

      {activeTab === 'questions' && (
        <QuestionBankTab
          interviewTypes={interviewTypes}
          allQuestions={allQuestions}
          setAllQuestions={setAllQuestions}
        />
      )}

      {activeTab === 'rubrics' && (
        <RubricStudioTab
          interviewTypes={interviewTypes}
          allCriteria={allCriteria}
          setAllCriteria={setAllCriteria}
          isAdmin={capabilities.canManageRubrics}
          onNavigateToGrade={() => navigate(ADMIN_TABS[0].path)}
        />
      )}

      {activeTab === 'users' && isTabPermitted && <UsersTab interviewTypes={interviewTypes} />}
    </div>
  );
}