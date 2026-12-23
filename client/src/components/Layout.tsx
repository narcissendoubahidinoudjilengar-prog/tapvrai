import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { roleLabels } from '../api';
import { useEffect, useState } from 'react';
import { api } from '../api';

const allLinks = [
  { to: '/dashboard', label: 'Tableau de bord', roles: ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT','CUSTOMER'] },
  { to: '/transfers', label: 'Transferts', roles: ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT','CUSTOMER'] },
  { to: '/clients', label: 'Clients / KYC', roles: ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT','CUSTOMER'] },
  { to: '/agencies', label: 'Agences', roles: ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT'] },
  { to: '/cash', label: 'Caisses', roles: ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT'] },
  { to: '/reports', label: 'Rapports', roles: ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT'] },
  { to: '/users', label: 'Utilisateurs', roles: ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER'] },
  { to: '/notifications', label: 'Notifications', roles: ['ADMIN','PROVINCE_MANAGER','AGENCY_MANAGER','AGENT','CUSTOMER'] },
  { to: '/audit', label: 'Audit', roles: ['ADMIN'] },
  { to: '/settings', label: 'Paramètres', roles: ['ADMIN'] }
];

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    api<{ notifications: any[] }>('/notifications').then((data) => setUnread(data.notifications.filter((n) => n.status !== 'READ').length)).catch(() => {});
  }, []);

  const links = allLinks.filter((link) => user && link.roles.includes(user.role));
  const onLogout = async () => { await logout(); navigate('/login'); };

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">Transfer<span>Tchad</span></div>
        <nav>
          {links.map((link) => <NavLink key={link.to} to={link.to} end={link.to === '/'}>{link.label}</NavLink>)}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <div>
            <strong>{user?.fullName}</strong>
            <span className="muted"> {user ? roleLabels[user.role] : ''}</span>
          </div>
          <div className="topbar-actions">
            <NavLink to="/notifications" className="badge-link">Notifications {unread > 0 && <span className="badge">{unread}</span>}</NavLink>
            <button className="secondary" onClick={onLogout}>Déconnexion</button>
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  );
}
