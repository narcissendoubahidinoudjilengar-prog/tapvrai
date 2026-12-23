import { useEffect, useState } from 'react';
import { api, formatDate } from '../api';

export default function NotificationsPage() {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => { api('/notifications').then((d) => setItems(d.notifications)).catch(() => {}); }, []);
  const read = async (id: number) => { await api(`/notifications/${id}/read`, { method: 'POST' }); setItems(items.map((n) => n.id === id ? { ...n, status: 'READ' } : n)); };
  const readAll = async () => { await api('/notifications/read-all', { method: 'POST' }); setItems(items.map((n) => ({ ...n, status: 'READ' }))); };
  return (
    <div>
      <div className="page-header"><div><h1>Notifications</h1><p>Alertes et événements liés à votre compte.</p></div><button className="secondary" onClick={readAll}>Tout marquer lu</button></div>
      <section className="panel">
        {items.map((n) => <div key={n.id} className={`notification ${n.status === 'READ' ? 'read' : ''}`}>
          <div><strong>{n.title}</strong><p>{n.message}</p><small>{formatDate(n.created_at)}</small></div>
          {n.status !== 'READ' && <button className="secondary" onClick={() => read(n.id)}>Marquer lu</button>}
        </div>)}
        {!items.length && <div className="empty">Aucune notification.</div>}
      </section>
    </div>
  );
}
