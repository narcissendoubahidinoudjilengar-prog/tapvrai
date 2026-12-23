import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatXaf, formatDate, roleLabels } from '../api';
import { useAuth } from '../AuthContext';

export default function Dashboard() {
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [transfers, setTransfers] = useState<any[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/reports/dashboard').then(setData).catch((e) => setError(e.message));
    api('/transfers?limit=8').then((d) => setTransfers(d.transfers)).catch(() => {});
  }, []);

  if (error) return <div className="alert error">{error}</div>;
  if (!data) return <div>Chargement…</div>;

  const roleContent: Record<string, { title: string; text: string; links: { to: string; label: string }[] }> = {
    ADMIN: { title: 'Espace administration', text: 'Supervision nationale, utilisateurs, agences, paramètres, rapports et audit.', links: [{ to: '/users', label: 'Utilisateurs' }, { to: '/settings', label: 'Paramètres' }, { to: '/audit', label: 'Audit' }] },
    PROVINCE_MANAGER: { title: 'Espace provincial', text: 'Suivi des agences et transferts de votre province.', links: [{ to: '/agencies', label: 'Agences' }, { to: '/reports', label: 'Rapports' }] },
    AGENCY_MANAGER: { title: 'Espace responsable agence', text: 'Gestion de votre caisse, liquidité, agents et opérations de l’agence.', links: [{ to: '/cash', label: 'Caisses' }, { to: '/transfers', label: 'Transferts' }, { to: '/users', label: 'Utilisateurs' }] },
    AGENT: { title: 'Espace agent', text: 'Création de transferts, vérification des retraits et suivi de caisse.', links: [{ to: '/transfers', label: 'Transferts' }, { to: '/clients', label: 'Clients' }, { to: '/cash', label: 'Caisses' }] },
    CUSTOMER: { title: 'Espace client', text: 'Consultation de vos transferts et de votre fiche client. Les opérations sont réalisées via les agences partenaires.', links: [{ to: '/transfers', label: 'Mes transferts' }, { to: '/clients', label: 'Ma fiche client' }] }
  };
  const currentRole = roleContent[user?.role || 'CUSTOMER'];

  return (
    <div>
      <div className="page-header"><div><h1>Tableau de bord</h1><p>Vue d’ensemble des transferts et de la liquidité.</p></div></div>
      <div className="cards">
        <div className="card"><span>Transferts</span><strong>{data.totals.count}</strong></div>
        <div className="card"><span>Montant payé</span><strong>{formatXaf(data.totals.paid_amount)}</strong></div>
        <div className="card"><span>En attente de retrait</span><strong>{formatXaf(data.totals.available_amount)}</strong></div>
        <div className="card"><span>Frais générés</span><strong>{formatXaf(data.totals.fees)}</strong></div>
        <div className="card"><span>Payés aujourd’hui</span><strong>{data.totals.todayCount}</strong></div>
        <div className="card"><span>Notifications</span><strong>{data.pendingNotifications}</strong></div>
      </div>

      <section className="panel role-panel">
        <div>
          <h2>{currentRole.title}</h2>
          <p className="muted">{currentRole.text} — Profil : {user ? roleLabels[user.role] : ''}.</p>
        </div>
        <div className="role-links">{currentRole.links.map((link) => <Link key={link.to} to={link.to}>{link.label}</Link>)}</div>
      </section>

      <div className="grid-2">
        <section className="panel">
          <h2>Liquidité des agences</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Agence</th><th>Province</th><th>Caisse</th><th>Solde</th></tr></thead>
            <tbody>
              {data.agencies.map((a: any) => (
                <tr key={a.id}>
                  <td>{a.name}<br /><small>{a.code}</small></td>
                  <td>{a.provinceName}</td>
                  <td>{a.registerOpen ? 'Ouverte' : 'Fermée'}</td>
                  <td className={a.lowCash ? 'danger-text' : ''}>{formatXaf(a.balance)}{a.lowCash && <small> — seuil</small>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </section>
        <section className="panel">
          <h2>Derniers transferts</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Référence</th><th>Expéditeur</th><th>Bénéficiaire</th><th>Statut</th><th>Montant</th></tr></thead>
            <tbody>
              {transfers.map((t) => (
                <tr key={t.id}>
                  <td><Link to="/transfers">{t.publicRef}</Link><br /><small>{formatDate(t.createdAt)}</small></td>
                  <td>{t.senderClient?.fullName}</td>
                  <td>{t.receiverClient?.fullName}</td>
                  <td><StatusBadge status={t.status} /></td>
                  <td>{formatXaf(t.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </section>
      </div>
      {user?.role === 'CUSTOMER' && <div className="notice">Votre compte client est actif. Les opérations de transfert sont réalisées par les agents des agences partenaires.</div>}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const labels: Record<string, string> = { AVAILABLE: 'Disponible', PAID: 'Payé', REFUNDED: 'Remboursé', CANCELLED: 'Annulé', EXPIRED: 'Expiré', BLOCKED: 'Bloqué', PENDING_VALIDATION: 'En validation', DRAFT: 'Brouillon' };
  return <span className={`status status-${status}`}>{labels[status] || status}</span>;
}
