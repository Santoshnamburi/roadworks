import { useEffect } from 'react';
import { Routes, Route, NavLink, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import Login from './pages/Login';
import ContractorGrievances from './pages/ContractorGrievances';
import NewGrievance from './pages/NewGrievance';
import GrievanceDetail from './pages/GrievanceDetail';
import OfficerQueue from './pages/OfficerQueue';
import Dashboard from './pages/Dashboard';
import Notifications from './pages/Notifications';
import Admin from './pages/Admin';

function Layout({ children }: { children: React.ReactNode }) {
  const { me, logout } = useAuth();
  const isOfficer = me?.role === 'level1' || me?.role === 'level2' || me?.role === 'level3';
  return (
    <div className="layout">
      <aside className="sidebar">
        <h1>Rodic Grievances</h1>
        {me?.role === 'contractor' && (
          <>
            <NavLink to="/grievances">My grievances</NavLink>
            <NavLink to="/grievances/new">Raise grievance</NavLink>
            <NavLink to="/notifications">Notifications</NavLink>
          </>
        )}
        {isOfficer && (
          <>
            <NavLink to="/queue">Work queue</NavLink>
            <NavLink to="/dashboard">Dashboard</NavLink>
            <NavLink to="/notifications">Notifications</NavLink>
          </>
        )}
        {me?.role === 'admin' && (
          <>
            <NavLink to="/dashboard">Dashboard</NavLink>
            <NavLink to="/admin">Admin</NavLink>
            <NavLink to="/notifications">Notifications</NavLink>
          </>
        )}
        <div className="role">
          {me?.displayName} · {me?.role}
          <br />
          <button className="secondary" style={{ marginTop: 8, width: '100%' }} onClick={logout}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}

function Protected({ children }: { children: React.ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="main muted">Loading…</div>;
  if (!me) return <Navigate to="/login" state={{ from: location }} replace />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  const { me, loading, refresh } = useAuth();
  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <Routes>
      <Route path="/login" element={me ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/" element={<Protected><Navigate to={me?.role === 'contractor' ? '/grievances' : me?.role === 'admin' ? '/dashboard' : '/queue'} replace /></Protected>} />
      <Route path="/grievances" element={<Protected><ContractorGrievances /></Protected>} />
      <Route path="/grievances/new" element={<Protected><NewGrievance /></Protected>} />
      <Route path="/grievances/:id" element={<Protected><GrievanceDetail /></Protected>} />
      <Route path="/queue" element={<Protected><OfficerQueue /></Protected>} />
      <Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
      <Route path="/notifications" element={<Protected><Notifications /></Protected>} />
      <Route path="/admin" element={<Protected><Admin /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
