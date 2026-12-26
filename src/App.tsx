import { BrowserRouter, Routes, Route, Navigate, useSearchParams } from 'react-router-dom';
import { ADMIN_TABS } from './lib/adminTabs';
import { AuthProvider } from './contexts/AuthContext';
import { ToastProvider } from './components/common/Toast';
import { Navbar } from './components/layout/Navbar';
import { AnalyticsTracker } from './components/common/AnalyticsTracker';
import { StaffRoute, AuthenticatedRoute, GuestOnlyRoute } from './components/auth/Guards';

import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { PublicScorecardPage } from './pages/PublicScorecardPage';
import { CandidateHistoryPage } from './pages/CandidateHistoryPage';

/** Keeps old `/admin` and `/admin?tab=questions` links working. */
function LegacyAdminRedirect() {
  const [searchParams] = useSearchParams();
  const tab = ADMIN_TABS.find(({ id }) => id === searchParams.get('tab')) ?? ADMIN_TABS[0];
  return <Navigate to={tab.path} replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route
        path="/login"
        element={
          <GuestOnlyRoute>
            <LoginPage />
          </GuestOnlyRoute>
        }
      />
      {/* One layout route, so moving between these pages keeps the loaded data */}
      <Route
        element={
          <StaffRoute>
            <AdminDashboardPage />
          </StaffRoute>
        }
      >
        {ADMIN_TABS.map(({ id, path }) => (
          <Route key={id} path={path} element={null} />
        ))}
      </Route>
      <Route path="/admin" element={<LegacyAdminRedirect />} />
      <Route
        path="/history"
        element={
          <AuthenticatedRoute>
            <CandidateHistoryPage />
          </AuthenticatedRoute>
        }
      />
      <Route path="/r/:token" element={<PublicScorecardPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AnalyticsTracker />
      <AuthProvider>
        <ToastProvider>
          <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
            <Navbar />
            <main className="flex-1">
              <AppRoutes />
            </main>
          </div>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
};

export default App;
