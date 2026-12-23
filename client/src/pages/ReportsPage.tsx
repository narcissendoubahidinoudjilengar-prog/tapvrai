import { useEffect, useState } from 'react';
import { api, formatDate, formatXaf } from '../api';
import { StatusBadge } from './Dashboard';

export default function ReportsPage() {
  const today = new Date().toISOString().slice(0, 10);
  const monthAgo = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const [tab, setTab] = useState<'transfers' | 'cash' | 'commissions'>('transfers');
  const [from, setFrom] = useState(monthAgo);
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState('');
  const [data, setData] = useState<any>({ transfers: [], movements: [], balances: [], commissions: [] });
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const params = `from=${from}&to=${to}${status ? `&status=${status}` : ''}`;
      const [t, c, m] = await Promise.all([
        api(`/reports/transfers?${params}`),
        api(`/reports/cash?from=${from}&to=${to}`),
        api(`/reports/commissions?from=${from}&to=${to}`)
      ]);
      setData({ transfers: t.transfers, movements: c.movements, balances: c.balances, commissions: m.commissions });
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { load(); }, [from, to, status]);

  return (
    <div>
      <div className="page-header"><div><h1>Rapports et exports</h1><p>États par période, agence, agent et export CSV.</p></div>
        <a className="button-link" href={`/api/v1/reports/export/transfers.csv?from=${from}&to=${to}${status ? `&status=${status}` : ''}`}>Exporter CSV</a>
      </div>
      {error && <div className="alert error">{error}</div>}
      <section className="panel filters">
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tous statuts</option>{['AVAILABLE','PAID','REFUNDED','CANCELLED','EXPIRED','BLOCKED'].map((s) => <option key={s}>{s}</option>)}</select>
        <div className="tabs">{(['transfers','cash','commissions'] as const).map((t) => <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t === 'transfers' ? 'Transferts' : t === 'cash' ? 'Caisse' : 'Commissions'}</button>)}</div>
      </section>

      {tab === 'transfers' && <section className="panel"><div className="table-wrap"><table>
        <thead><tr><th>Référence</th><th>Expéditeur</th><th>Bénéficiaire</th><th>Envoi</th><th>Paiement</th><th>Agent</th><th>Montant</th><th>Frais</th><th>Statut</th><th>Date</th></tr></thead>
        <tbody>{data.transfers.map((t: any) => <tr key={t.public_ref}><td>{t.public_ref}</td><td>{t.sender}</td><td>{t.receiver}</td><td>{t.sending_agency}</td><td>{t.paying_agency}<br /><small>{t.payment_method === 'AIRTEL_MONEY' ? 'Airtel Money' : t.payment_method === 'MOOV_MONEY' ? 'Moov Money' : t.payment_method === 'BANK_CARD' ? 'Carte bancaire' : 'Espèces'} {t.payment_reference || ''}</small></td><td>{t.agent}</td><td>{formatXaf(t.amount)}</td><td>{formatXaf(t.fee)}</td><td><StatusBadge status={t.status} /></td><td>{formatDate(t.created_at)}</td></tr>)}</tbody>
      </table></div></section>}

      {tab === 'cash' && <div className="grid-2">
        <section className="panel"><h2>Soldes</h2><div className="table-wrap"><table><thead><tr><th>Agence</th><th>Statut</th><th>Solde</th></tr></thead><tbody>{data.balances.map((b: any) => <tr key={b.agency_id}><td>{b.agency}</td><td>{b.register_status}</td><td>{formatXaf(b.balance)}</td></tr>)}</tbody></table></div></section>
        <section className="panel"><h2>Mouvements</h2><div className="table-wrap"><table><thead><tr><th>Agence</th><th>Type</th><th>Sens</th><th>Montant</th><th>Nombre</th></tr></thead><tbody>{data.movements.map((m: any, i: number) => <tr key={i}><td>{m.agency}</td><td>{m.type}</td><td>{m.direction}</td><td>{formatXaf(m.amount)}</td><td>{m.count}</td></tr>)}</tbody></table></div></section>
      </div>}

      {tab === 'commissions' && <section className="panel"><div className="table-wrap"><table>
        <thead><tr><th>Transfert</th><th>Agence</th><th>Taux</th><th>Montant</th><th>Date</th></tr></thead>
        <tbody>{data.commissions.map((c: any) => <tr key={c.id}><td>{c.public_ref}</td><td>{c.agency}</td><td>{c.rate_percent}%</td><td>{formatXaf(c.amount)}</td><td>{formatDate(c.created_at)}</td></tr>)}
        {!data.commissions.length && <tr><td colSpan={5} className="empty">Aucune commission.</td></tr>}</tbody>
      </table></div></section>}
    </div>
  );
}
