import { useEffect, useState, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { trackEvent } from '../lib/analytics';
import { fetchApi } from '../lib/apiClient';
import { SessionFilterBar } from '../components/history/SessionFilterBar';
import { CandidateStatsOverview } from '../components/history/CandidateStatsOverview';
import { SessionsTable } from '../components/history/SessionsTable';
import {
  HistoryEvaluation,
  computeEvaluationMetrics,
  extractUniqueCandidates,
  filterEvaluations,
} from '../lib/candidateStats';
import { Inbox, Loader2, Users } from 'lucide-react';

export const STAFF_SESSIONS_PAGE_SIZE = 100;

export function CandidateHistoryPage() {
  const { canGrade, isAdmin } = useAuth();
  const [searchParams] = useSearchParams();
  const isGivenView = canGrade && searchParams.get('view') !== 'received';

  const tabs = [
    { label: isAdmin ? 'All sessions' : 'Feedback I gave', to: '/history', isActive: isGivenView },
    { label: 'Feedback I received', to: '/history?view=received', isActive: !isGivenView },
  ];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      {canGrade && (
        <nav
          aria-label="Feedback views"
          className="inline-flex rounded-xl p-1 bg-slate-100 border border-slate-200 shadow-2xs"
        >
          {tabs.map(({ label, to, isActive }) => (
            <Link
              key={to}
              to={to}
              aria-current={isActive ? 'page' : undefined}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                isActive ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </Link>
          ))}
        </nav>
      )}

      {/* The key starts each view fresh, so one list never shows under the other's tab */}
      <SessionsView key={isGivenView ? 'given' : 'received'} isGivenView={isGivenView} />
    </div>
  );
}

interface SessionsViewProps {
  /** True for sessions the user graded (every session for admins), false for feedback they received. */
  isGivenView: boolean;
}

function SessionsView({ isGivenView }: SessionsViewProps) {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [evaluations, setEvaluations] = useState<HistoryEvaluation[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [staffOffset, setStaffOffset] = useState<number>(0);
  const [hasMoreSessions, setHasMoreSessions] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const hasLoadedOnceRef = useRef(false);

  const selectedCandidateId = isGivenView ? searchParams.get('candidate') : null;

  useEffect(() => {
    document.title = isGivenView
      ? 'Conducted Sessions — MockSignal'
      : 'My Mock Interviews — MockSignal';
  }, [isGivenView]);

  // Reset pagination when the signed-in user or role view changes
  useEffect(() => {
    hasLoadedOnceRef.current = false;
    setStaffOffset(0);
    setEvaluations([]);
    setHasMoreSessions(false);
    setError(null);
  }, [user?.email, isGivenView]);

  useEffect(() => {
    if (!user?.email) {
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();

    const fetchEvaluations = async () => {
      try {
        if (!hasLoadedOnceRef.current || !isGivenView || staffOffset === 0) {
          setIsLoading(true);
        } else {
          setIsLoadingMore(true);
        }
        setError(null);

        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (controller.signal.aborted) return;

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (session?.access_token) {
          headers['Authorization'] = `Bearer ${session.access_token}`;
        }

        const endpoint = isGivenView
          ? `/api/v1/evaluations?limit=${STAFF_SESSIONS_PAGE_SIZE}&offset=${staffOffset}`
          : '/api/v1/history';

        const res = await fetchApi(endpoint, endpoint, {
          headers,
          signal: controller.signal,
        });

        if (!res.ok) {
          if (res.status === 401) {
            await supabase.auth.signOut({ scope: 'local' });
            setIsLoading(false);
            return;
          }
          throw new Error(`Failed to load evaluations: ${res.status}`);
        }

        const data = (await res.json()) as {
          evaluations?: HistoryEvaluation[];
          has_more?: boolean;
        };
        const rows = Array.isArray(data.evaluations) ? data.evaluations : [];

        if (isGivenView) {
          setHasMoreSessions(Boolean(data.has_more));
          setEvaluations((prev) => {
            if (staffOffset === 0) return rows;
            const seen = new Set(prev.map((ev) => ev.id));
            return [...prev, ...rows.filter((ev) => !seen.has(ev.id))];
          });
        } else {
          setHasMoreSessions(false);
          setEvaluations(rows);
        }
        hasLoadedOnceRef.current = true;
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const e = err as Error;
        console.error('Failed to load evaluations:', e);
        setError(e.message || 'Unable to retrieve evaluations');
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    };

    fetchEvaluations();

    /**
     * Whenever isGivenView, user.email, staffOffset change, then the 
     * controller aborts so a stale request for getting evalautions due to an old profile
     * in the AuthContext being the truth is mitigated in favor of the latest auth profile 
     * being the source of truth for the "currently logged in user"
     */
    return () => controller.abort();
  }, [user?.email, isGivenView, staffOffset]);

  const candidateOptions = useMemo(
    () => (isGivenView ? extractUniqueCandidates(evaluations) : []),
    [isGivenView, evaluations]
  );

  const selectedCandidate = useMemo(() => {
    if (!isGivenView || !selectedCandidateId) return null;
    return candidateOptions.find((c) => c.id === selectedCandidateId) || null;
  }, [isGivenView, selectedCandidateId, candidateOptions]);

  // Metrics are computed strictly for a single candidate (never mixed across candidates)
  const scopedEvaluationsForStats = useMemo(() => {
    if (!isGivenView) return evaluations;
    if (!selectedCandidate) return [];
    return evaluations.filter((ev) => ev.candidate_id === selectedCandidate.id);
  }, [isGivenView, evaluations, selectedCandidate]);

  const overallMetrics = useMemo(
    () => computeEvaluationMetrics(scopedEvaluationsForStats),
    [scopedEvaluationsForStats]
  );

  const filteredEvaluations = useMemo(
    () =>
      filterEvaluations(evaluations, {
        candidateId: selectedCandidate?.id,
        searchQuery,
        includeCandidateFields: isGivenView,
      }),
    [evaluations, selectedCandidate, searchQuery, isGivenView]
  );

  const handleSelectCandidate = (
    candidateId: string,
    source: 'table_candidate' | 'filter_dropdown'
  ) => {
    if (!candidateId) {
      setSearchParams({});
      trackEvent('candidate_history_cleared');
      return;
    }
    setSearchParams({ candidate: candidateId });
    trackEvent('candidate_history_selected', { source });
  };

  const handleClearCandidateFilter = () => {
    setSearchParams({});
    trackEvent('candidate_history_cleared');
  };

  const showStats = !isGivenView || Boolean(selectedCandidate);
  const isInvalidCandidateParam = Boolean(
    isGivenView && selectedCandidateId && !selectedCandidate
  );

  if (isLoading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        <p className="text-sm font-medium text-slate-500">
          {isGivenView
            ? 'Loading conducted interview sessions...'
            : 'Retrieving your mock interview history...'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="pb-6 border-b border-slate-200">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              {!isGivenView
                ? 'Mock Interview Progression'
                : selectedCandidate
                ? selectedCandidate.full_name
                : 'Conducted Interview Sessions'}
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              {!isGivenView
                ? 'Track your calibrated rubric scores, feedback history, and technical growth over time.'
                : selectedCandidate
                ? `Candidate-level rubric stats and session history (${selectedCandidate.email}).`
                : 'Search conducted sessions or select a candidate to inspect candidate-level stats.'}
            </p>
          </div>

          {!isGivenView ? (
            <div className="text-xs text-slate-500 font-medium bg-slate-100 px-3 py-1.5 rounded-lg w-fit">
              Account: <strong className="text-slate-700">{user?.email}</strong>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 text-xs text-slate-600 font-medium bg-slate-100 px-3 py-1.5 rounded-lg w-fit">
              <Users className="h-3.5 w-3.5 text-blue-600" />
              <span>
                <strong className="text-slate-900">{candidateOptions.length}</strong>{' '}
                {candidateOptions.length === 1 ? 'candidate' : 'candidates'} ·{' '}
                <strong className="text-slate-900">{evaluations.length}</strong>{' '}
                {evaluations.length === 1 ? 'session' : 'sessions'}
              </span>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
          {error}
        </div>
      )}

      {evaluations.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-dashed border-slate-200 p-8 space-y-4">
          <div className="h-14 w-14 rounded-2xl bg-blue-50 text-blue-600 mx-auto flex items-center justify-center">
            <Inbox className="h-7 w-7" />
          </div>
          <h3 className="text-lg font-bold text-slate-900">No mock interview records yet</h3>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            {isGivenView
              ? 'Once an evaluation is published from the grading dashboard, sessions will appear here.'
              : `Once an interviewer publishes a scorecard for ${user?.email}, it will automatically populate your longitudinal dashboard here.`}
          </p>
        </div>
      ) : (
        <>
          <SessionFilterBar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            canGrade={isGivenView}
            candidateOptions={candidateOptions}
            selectedCandidateId={selectedCandidate?.id || ''}
            hasCandidateParam={Boolean(selectedCandidateId)}
            onSelectCandidate={(id) => handleSelectCandidate(id, 'filter_dropdown')}
            onClearCandidateFilter={handleClearCandidateFilter}
          />

          {isInvalidCandidateParam ? (
            <div className="text-center py-12 bg-white rounded-2xl border border-slate-200 p-8 space-y-3">
              <h3 className="text-base font-bold text-slate-900">Candidate not found</h3>
              <p className="text-sm text-slate-600">
                No evaluated sessions match the selected candidate filter.
              </p>
              <button
                type="button"
                onClick={handleClearCandidateFilter}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition"
              >
                Show All Candidates
              </button>
            </div>
          ) : (
            <>
              {showStats && (
                <CandidateStatsOverview
                  metrics={overallMetrics}
                  isStaffView={isGivenView}
                />
              )}

              <SessionsTable
                evaluations={filteredEvaluations}
                canGrade={isGivenView}
                onSelectCandidate={(id) => handleSelectCandidate(id, 'table_candidate')}
                onResetFilters={() => {
                  setSearchQuery('');
                  if (selectedCandidateId) handleClearCandidateFilter();
                }}
              />

              {isGivenView && hasMoreSessions && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={isLoadingMore}
                    onClick={() => setStaffOffset((prev) => prev + STAFF_SESSIONS_PAGE_SIZE)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition shadow-sm disabled:opacity-50"
                  >
                    {isLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />}
                    <span>{isLoadingMore ? 'Loading older sessions...' : 'Load Older Sessions'}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}