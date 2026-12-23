import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api';

export default function SettingsPage() {
  const [settings, setSettings] = useState<any>(null);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  useEffect(() => { api('/admin/settings').then((d) => setSettings(d.settings)).catch((e) => setMessage({ type: 'error', text: e.message })); }, []);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    try { await api('/admin/settings', { method: 'PATCH', body: JSON.stringify(settings) }); setMessage({ type: 'success', text: 'Paramètres enregistrés.' }); }
    catch (e: any) { setMessage({ type: 'error', text: e.message }); }
  };
  if (!settings) return <div>Chargement…</div>;
  const field = (key: string, label: string) => <><label>{label}</label><input type="number" value={settings[key]} onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })} /></>;
  return (
    <div>
      <div className="page-header"><div><h1>Paramètres</h1><p>Tarification, plafonds, validité des codes et seuils.</p></div></div>
      {message && <div className={`alert ${message.type}`}>{message.text}</div>}
      <form className="panel form-grid" onSubmit={save}>
        {field('feePercent', 'Frais (%)')}
        {field('minFee', 'Frais minimum (XAF)')}
        {field('maxFee', 'Frais maximum (XAF)')}
        {field('transferValidityHours', 'Validité du transfert (heures)')}
        {field('maxCodeAttempts', 'Tentatives code max')}
        {field('agencyCommissionPercent', 'Commission agence (%)')}
        {field('maxTransferAmount', 'Montant maximum (XAF)')}
        {field('defaultCashAlertThreshold', 'Seuil alerte caisse (XAF)')}
        <button>Enregistrer</button>
      </form>
    </div>
  );
}
