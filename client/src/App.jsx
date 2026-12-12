import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useApp } from './context/AppContext.jsx';
import MainLayout from './components/MainLayout.jsx';
import { Spinner } from './components/Common.jsx';
import LoginPage from './pages/LoginPage.jsx';
import ListPage from './pages/ListPage.jsx';
import PlaceDetailPage from './pages/PlaceDetailPage.jsx';
import PlaceFormPage from './pages/PlaceFormPage.jsx';
import CategoriesPage from './pages/CategoriesPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

function RequireAuth({ children }) {
  const { authed } = useApp();
  const location = useLocation();
  if (authed === null) {
    return (
      <div className="splash">
        <img src="/pwa-192x192.png" alt="" width="72" height="72" />
        <Spinner label="Đang khởi động…" />
      </div>
    );
  }
  if (!authed) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return children;
}

export default function App() {
  const { authed } = useApp();
  return (
    <Routes>
      <Route
        path="/login"
        element={authed === null ? <div className="splash"><Spinner label="Đang khởi động…" /></div> : <LoginPage />}
      />
      <Route
        element={
          <RequireAuth>
            <MainLayout />
          </RequireAuth>
        }
      >
        <Route index element={<ListPage />} />
        <Route path="map" element={<ListPage />} />
        <Route path="places/new" element={<PlaceFormPage key="new" />} />
        <Route path="places/:id" element={<PlaceDetailPage />} />
        <Route path="places/:id/edit" element={<PlaceFormPage key="edit" />} />
        <Route path="categories" element={<CategoriesPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
