import { Link } from 'react-router-dom';
import { useAuth } from '../AuthContext';

const rules = [
  'Service réservé aux personnes majeures de 18 ans et plus.',
  'Un compte client est créé par téléphone ou email avec code de confirmation OTP.',
  'Les comptes agent, responsable et administrateur sont créés par la direction.',
  'Chaque transfert affiche les frais avant confirmation et reçoit une référence unique.',
  'Le retrait se fait avec un code à usage unique, une identité vérifiée et une caisse suffisante.',
  'Les données personnelles et pièces justificatives sont traitées de manière confidentielle.',
  'Airtel Money, Moov Money, carte bancaire et espèces en agence sont pris en charge selon les agences.'
];

export default function Landing() {
  const { user } = useAuth();
  return (
    <div className="landing">
      <section className="landing-hero">
        <div className="landing-card">
          <div className="brand">Transfer<span>Tchad</span></div>
          <p className="eyebrow">Plateforme nationale de transfert d’argent — Tchad</p>
          <h1>Bienvenue sur TransferTchad</h1>
          <p className="lead">Envoyez et retirez des fonds entre les provinces, villes et localités du Tchad avec un parcours simple, sécurisé et traçable.</p>
          <div className="landing-actions">
            {user ? <Link className="button-link" to="/dashboard">Ouvrir mon espace</Link> : <>
              <Link className="button-link" to="/login">Se connecter</Link>
              <Link className="button-link secondary" to="/login?mode=register">Créer un compte</Link>
            </>}
          </div>
        </div>
      </section>
      <section className="landing-rules">
        <h2>Règles d’utilisation et confidentialité</h2>
        <div className="rules-grid">
          {rules.map((rule) => <div className="rule" key={rule}><span>✓</span>{rule}</div>)}
        </div>
        <p className="muted">En créant un compte, vous confirmez avoir lu et accepté ces règles. Vos données servent uniquement à la gestion des transferts, à la sécurité et aux obligations légales applicables.</p>
      </section>
    </div>
  );
}
