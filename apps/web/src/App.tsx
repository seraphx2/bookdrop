import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { SettingsLayout } from './components/SettingsLayout';
import { ActivityPage } from './pages/ActivityPage';
import { BackloadPage } from './pages/BackloadPage';
import { BookDetailPage } from './pages/BookDetailPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { LibraryPage } from './pages/LibraryPage';
import { MigrationPage } from './pages/MigrationPage';
import { SettingsPage } from './pages/SettingsPage';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<LibraryPage />} />
        <Route path="/books/:id" element={<BookDetailPage />} />
        <Route path="/discover" element={<DiscoverPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/settings" element={<SettingsLayout />}>
          <Route index element={<SettingsPage />} />
          <Route path="import" element={<BackloadPage />} />
          <Route path="organize" element={<MigrationPage mode="organize" />} />
          <Route path="calibre" element={<MigrationPage mode="calibre" />} />
          <Route path="migration" element={<Navigate to="/settings/organize" replace />} />
        </Route>
        {/* Keep legacy routes redirecting cleanly */}
        <Route path="/backload" element={<Navigate to="/settings/import" replace />} />
        <Route path="/migration" element={<Navigate to="/settings/organize" replace />} />
      </Route>
    </Routes>
  );
}
