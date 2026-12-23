import { FormEvent, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../AuthContext';

export default function Login() {
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER'>(searchParams.get('mode') === 'register' ? 'REGISTER' : 'LOGIN');
  const [identifier, setIdentifier] = useState('');
  const [fullName, setFullName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [acceptedRules, setAcceptedRules] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { refresh } = useAuth();
  const navigate = useNavigate();

  const requestCode = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'REGISTER' && (!fullName.trim() || !birthDate || !acceptedRules)) {
      setMessage({ type: 'error', text: 'Renseignez votre nom, votre date de naissance et acceptez les règles pour créer un compte majeur.' });
      return;
    }
    setBusy(true); setMessage(null);
    try {
      const data = await api<{ devCode?: string; expiresInMinutes?: number }>('/auth/request-code', { method: 'POST', body: JSON.stringify({ identifier, purpose: mode }) });
      setCodeSent(true);
      setDevCode(data.devCode || null);
      setMessage({ type: 'success', text: `Code envoyé. Valide pendant ${data.expiresInMinutes || 10} minutes.` });
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message });
    } finally { setBusy(false); }
  };

  const verify = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setMessage(null);
    try {
      await api('/auth/verify', { method: 'POST', body: JSON.stringify({ identifier, purpose: mode, code, ...(mode === 'REGISTER' ? { fullName, birthDate, acceptedRules } : {}) }) });
      await refresh();
      navigate('/dashboard');
    } catch (error: any) {
      setMessage({ type: 'error', text: error.message });
    } finally { setBusy(false); }
  };

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={codeSent ? verify : requestCode}>
        <div className="brand">Transfer<span>Tchad</span></div>
        <p className="muted">Plateforme nationale de transfert d’argent — Tchad</p>
        <div className="tabs">
          <button type="button" className={mode === 'LOGIN' ? 'active' : ''} onClick={() => { setMode('LOGIN'); setCodeSent(false); setCode(''); }}>Connexion</button>
          <button type="button" className={mode === 'REGISTER' ? 'active' : ''} onClick={() => { setMode('REGISTER'); setCodeSent(false); setCode(''); }}>Créer un compte</button>
        </div>
        <label>Adresse email ou numéro de téléphone international</label>
        <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="+235... ou nom@exemple.td" required disabled={codeSent} />
        {mode === 'REGISTER' && !codeSent && <>
          <label>Nom complet</label>
          <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Prénom et nom" required />
          <label>Date de naissance</label>
          <input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} required />
          <label className="checkbox-label">
            <input type="checkbox" checked={acceptedRules} onChange={(e) => setAcceptedRules(e.target.checked)} required />
            <span>J’ai au moins 18 ans et j’accepte les règles d’utilisation et la politique de confidentialité.</span>
          </label>
          <div className="notice">La création en ligne est réservée aux comptes clients majeurs. Les comptes agent, responsable et administrateur sont créés par la direction.</div>
        </>}
        {codeSent && <>
          <label>Code de confirmation</label>
          <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="123456" inputMode="numeric" required autoFocus />
          {devCode && <div className="notice">Mode développement — code : <strong>{devCode}</strong></div>}
        </>}
        {message && <div className={`alert ${message.type}`}>{message.text}</div>}
        <button disabled={busy}>{busy ? 'Veuillez patienter…' : codeSent ? 'Confirmer et entrer' : 'Recevoir le code'}</button>
        {codeSent && <button type="button" className="link-button" onClick={() => { setCodeSent(false); setCode(''); setDevCode(null); }}>Modifier l’identifiant</button>}
      </form>
    </div>
  );
}
