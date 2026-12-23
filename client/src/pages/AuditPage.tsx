import { useEffect, useState } from 'react';
import { api, formatDate } from '../api';

export default function AuditPage() {
  const [logs, setLogs] = useState<any[]>([]);
  useEffect(() => { api('/admin/audit').then((d) => setLogs(d.logs)).catch(() => {}); }, []);
  return (
    <div>
      <div className="page-header"><div><h1>Journal d’audit</h1><p>Traçabilité des opérations sensibles et financières.</p></div></div>
      <section className="panel"><div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Acteur</th><th>Action</th><th>Entité</th><th>Identifiant</th><th>Détails</th><th>IP</th></tr></thead>
        <tbody>{logs.map((l) => <tr key={l.id}><td>{formatDate(l.created_at)}</td><td>{l.actor_name || 'Système'}</td><td>{l.action}</td><td>{l.entity_type}</td><td>{l.entity_id || '—'}</td><td><code>{JSON.stringify(l.details)}</code></td><td>{l.ip_address || '—'}</td></tr>)}</tbody>
      </table></div></section>
    </div>
  );
}
