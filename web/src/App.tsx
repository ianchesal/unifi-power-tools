import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { ApiError, checkSession, logout, onUnauthorized } from '@/api';
import { AdminPage } from '@/pages/AdminPage';
import { FindingPage } from '@/pages/FindingPage';
import { FindingsPage } from '@/pages/FindingsPage';
import { LoginPage, StartupError } from '@/pages/LoginPage';
import { PlaybookPage } from '@/pages/PlaybookPage';
import { TodayPage } from '@/pages/TodayPage';
import { TrendsPage } from '@/pages/TrendsPage';
import { AppShell } from '@/shell/AppShell';

export default function App() {
  // null while the session check is in flight.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  // Set when the session check failed for a reason other than "signed out".
  const [checkError, setCheckError] = useState<string | null>(null);

  useEffect(() => {
    // Any API call that comes back 401 (e.g. the cookie expired mid-use)
    // drops back to the login screen.
    onUnauthorized(() => setSignedIn(false));
    checkSession()
      .then(setSignedIn)
      .catch((err) => {
        const status = err instanceof ApiError ? err.status : 0;
        setCheckError(
          status === 429
            ? 'Too many requests right now. Wait a few minutes, then reload.'
            : 'Could not reach the server. Reload to try again.'
        );
      });
  }, []);

  if (checkError) return <StartupError message={checkError} />;
  if (signedIn === null) return null;
  if (!signedIn) return <LoginPage onSignedIn={() => setSignedIn(true)} />;

  return (
    <Routes>
      <Route element={<AppShell onSignOut={() => logout().finally(() => setSignedIn(false))} />}>
        <Route index element={<TodayPage />} />
        <Route path="findings" element={<FindingsPage />} />
        <Route path="findings/:id" element={<FindingPage />} />
        <Route path="trends" element={<TrendsPage />} />
        <Route path="playbook" element={<PlaybookPage />} />
        <Route path="admin" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
