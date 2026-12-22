import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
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
import { Loader2, ClipboardCheck, BookOpen, Sliders } from 'lucide-react';
import { GradingFormTab } from '../components/admin/GradingFormTab';
import { QuestionBankTab } from '../components/admin/QuestionBankTab';
import { RubricStudioTab } from '../components/admin/RubricStudioTab';
import { fetchApi } from '../lib/apiClient';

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
    if (res.status === 403) {
      // `/api/v1/evaluations` is admin-only until Phase 4 adds `interviewer_id` scoping.
      return [];
    }
    throw new Error(`Failed to load recent evaluations: ${res.status}`);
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
    throw new Error(`Failed to load interview types: ${res.status}`);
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
    throw new Error(`Failed to load questions: ${res.status}`);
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
        throw new Error(`Failed to load rubric criteria for ${type.name}: ${res.status}`);
      }
      const data = (await res.json()) as { criteria?: RubricCriterion[] };
      return Array.isArray(data.criteria) ? data.criteria : [];
    })
  );

  return results.flat();
}


export function AdminDashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: 'grade' | 'questions' | 'rubrics' =
    tabParam === 'questions' ? 'questions' : tabParam === 'rubrics' ? 'rubrics' : 'grade';

  const setActiveTab = (tab: 'grade' | 'questions' | 'rubrics') => {
    if (tab === 'grade') {
      setSearchParams({});
    } else {
      setSearchParams({ tab });
    }
  };

  const { isAdmin } = useAuth();
  const { success, error: showError } = useToast();

  // Reference data from database
  const [interviewTypes, setInterviewTypes] = useState<InterviewType[]>([]);
  const [allCriteria, setAllCriteria] = useState<RubricCriterion[]>([]);
  const [allQuestions, setAllQuestions] = useState<Question[]>([]);
  const [pastEvaluations, setPastEvaluations] = useState<AdminPastEvaluation[]>([]);
  const [isLoadingRefData, setIsLoadingRefData] = useState(true);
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
    } catch (err: unknown) {
      const e = err as Error;
      console.error('Failed to load admin reference data:', e);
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
    document.title =
      activeTab === 'questions'
        ? 'Question Bank — MockSignal'
        : activeTab === 'rubrics'
        ? 'Manage Rubrics — MockSignal'
        : 'Grade Interview — MockSignal';
  }, [activeTab]);

  // Route tab security gate: Rubric management is strictly restricted to Admins
  useEffect(() => {
    if (activeTab === 'rubrics' && !isAdmin && !isLoadingRefData) {
      showError('Restricted Access', 'The rubric calibration studio is restricted to administrators.');
      setActiveTab('grade');
    }
  }, [activeTab, isAdmin, isLoadingRefData, showError]);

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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-10">
      {/* Top Header & Tab Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 pb-6 border-b border-slate-200">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            {activeTab === 'grade'
              ? 'Grade Mock Interview'
              : activeTab === 'questions'
              ? 'Question Bank'
              : 'Rubric Calibration Studio'}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {activeTab === 'grade'
              ? 'Evaluate candidate performance against calibrated 1-5 rubrics and publish shareable scorecards.'
              : activeTab === 'questions'
              ? 'Manage reusable focus questions and prompts across technical interview tracks.'
              : 'Customize evaluation axes and calibrated 1–5 scale descriptions for interview tracks.'}
          </p>
        </div>

        {/* Tab switchers */}
        <div className="inline-flex rounded-xl p-1 bg-slate-100 border border-slate-200 self-start sm:self-auto shadow-2xs">
          <button
            type="button"
            onClick={() => setActiveTab('grade')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
              activeTab === 'grade'
                ? 'bg-white text-blue-600 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardCheck className="h-4 w-4 text-blue-600" />
            <span>Grade Interview</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('questions')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
              activeTab === 'questions'
                ? 'bg-white text-blue-600 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="h-4 w-4 text-blue-600" />
            <span>Question Bank</span>
            <span className="ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] bg-slate-200 text-slate-700">
              {allQuestions.length}
            </span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('rubrics')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                activeTab === 'rubrics'
                  ? 'bg-white text-blue-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sliders className="h-4 w-4 text-blue-600" />
              <span>Manage Rubrics</span>
            </button>
          )}
        </div>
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
          canSaveToBank={isAdmin}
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
          isAdmin={isAdmin}
          onNavigateToGrade={() => setActiveTab('grade')}
        />
      )}
    </div>
  );
}