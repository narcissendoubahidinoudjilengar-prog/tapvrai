import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './AuthContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import Landing from './pages/Landing';
import Dashboard from './pages/Dashboard';
import TransfersPage from './pages/TransfersPage';
import ClientsPage from './pages/ClientsPage';
import AgenciesPage from './pages/AgenciesPage';
import CashPage from './pages/CashPage';
import UsersPage from './pages/UsersPage';
import ReportsPage from './pages/ReportsPage';
import NotificationsPage from './pages/NotificationsPage';
import AuditPage from './pages/AuditPage';
import SettingsPage from './pages/SettingsPage';

function Protected({ children, roles }: { children: JSX.Element; roles?: string[] }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="center-page">Chargement…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route element={<Protected><Layout /></Protected>}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/transfers" element={<TransfersPage />} />
        <Route path="/clients" element={<ClientsPage />} />
        <Route path="/agencies" element={<Protected roles={['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT']}><AgenciesPage /></Protected>} />
        <Route path="/cash" element={<Protected roles={['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT']}><CashPage /></Protected>} />
        <Route path="/users" element={<Protected roles={['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER']}><UsersPage /></Protected>} />
        <Route path="/reports" element={<Protected roles={['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT']}><ReportsPage /></Protected>} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/audit" element={<Protected roles={['ADMIN']}><AuditPage /></Protected>} />
        <Route path="/settings" element={<Protected roles={['ADMIN']}><SettingsPage /></Protected>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
