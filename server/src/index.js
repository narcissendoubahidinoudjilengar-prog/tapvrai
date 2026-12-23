import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initDb } from './db/database.js';
import authRoutes from './routes/auth.js';
import clientRoutes from './routes/clients.js';
import agencyRoutes from './routes/agencies.js';
import transferRoutes from './routes/transfers.js';
import cashRoutes from './routes/cash.js';
import reportRoutes from './routes/reports.js';
import adminRoutes from './routes/admin.js';
import notificationRoutes from './routes/notifications.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const clientDist = path.resolve(rootDir, 'client', 'dist');
const port = Number(process.env.PORT || 3000);

initDb();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

const apiLimiter = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false });
const authLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false });
app.use('/api/', apiLimiter);
app.use('/api/v1/auth/', authLimiter);

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'transfert-argent-tchad', time: new Date().toISOString() }));
app.get('/api/v1/openapi.json', (_req, res) => {
  res.json({
    openapi: '3.0.3',
    info: { title: 'Plateforme nationale de transfert d’argent – Tchad', version: '1.0.0' },
    servers: [{ url: '/api/v1' }],
    paths: {
      '/auth/request-code': { post: { summary: 'Demande un code OTP de création ou connexion' } },
      '/auth/verify': { post: { summary: 'Vérifie le code OTP et ouvre la session' } },
      '/auth/me': { get: { summary: 'Retourne l’utilisateur connecté' } },
      '/clients': { get: { summary: 'Liste les clients' }, post: { summary: 'Crée un client' } },
      '/agencies': { get: { summary: 'Liste les agences' }, post: { summary: 'Crée une agence' } },
      '/transfers': { get: { summary: 'Liste les transferts' }, post: { summary: 'Crée un transfert' } },
      '/transfers/{ref}/pay': { post: { summary: 'Paie un transfert avec code de retrait' } },
      '/cash/summary': { get: { summary: 'Résumé de liquidité' } },
      '/reports/dashboard': { get: { summary: 'Tableau de bord' } },
      '/admin/users': { get: { summary: 'Liste les utilisateurs' }, post: { summary: 'Crée un utilisateur' } }
    }
  });
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/clients', clientRoutes);
app.use('/api/v1/agencies', agencyRoutes);
app.use('/api/v1/transfers', transferRoutes);
app.use('/api/v1/cash', cashRoutes);
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/notifications', notificationRoutes);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Route API introuvable.' }));

if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
} else {
  app.get('/', (_req, res) => res.send('API TransferTchad démarrée. Build le frontend avec npm --prefix client run build.'));
}

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(error.status || 500).json({ error: error.status ? error.message : 'Erreur interne du serveur.' });
});

app.listen(port, () => {
  console.log(`TransferTchad API prête sur http://localhost:${port}`);
});
