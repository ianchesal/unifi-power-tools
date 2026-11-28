import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { ApiError, checkSession, logout, onUnauthorized } from '@/api';
import { AdminPage } from '@/components/AdminPage';
import { PlaybookPage } from '@/components/PlaybookPage';
import { LegacyOverview } from '@/pages/LegacyOverview';
import { LoginPage, StartupError } from '@/pages/LoginPage';
import { OverviewPage } from '@/pages/OverviewPage';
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
        <Route index element={<OverviewPage />} />
        <Route path="findings" element={<LegacyOverview />} />
        <Route path="findings/:id" element={<LegacyOverview />} />
        <Route path="playbook" element={<PlaybookPage />} />
        <Route path="admin" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
