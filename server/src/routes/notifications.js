import { Router } from 'express';
import { db } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  const rows = db.prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 200`).all(req.user.id);
  res.json({ notifications: rows });
});

router.post('/:id/read', (req, res) => {
  db.prepare(`UPDATE notifications SET status='READ', read_at=? WHERE id=? AND user_id=?`).run(new Date().toISOString(), Number(req.params.id), req.user.id);
  res.json({ ok: true });
});

router.post('/read-all', (req, res) => {
  db.prepare(`UPDATE notifications SET status='READ', read_at=? WHERE user_id=? AND status != 'READ'`).run(new Date().toISOString(), req.user.id);
  res.json({ ok: true });
});

export default router;
