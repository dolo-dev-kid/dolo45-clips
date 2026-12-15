// Dolo45 Clips — admin API (Wesley, Dolo45, PIN at /admin).
//   POST   /api/admin/login — { pin } -> { token } (7-day session)
//   GET    /api/admin/clips — newest first
//   DELETE /api/admin/clips/:id
// Every route except login requires the admin JWT (see src/auth.js).
// The PIN is never logged and never echoed back.
const express = require('express');
const { Clip } = require('../models');
const { isConnected } = require('../db');
const { signAdminToken, requireAdmin, checkPin } = require('../auth');

const router = express.Router();

function publicClip(c) {
  return {
    id: String(c._id),
    title: c.title,
    gamer: c.gamer,
    game: c.game,
    clipUrl: c.clipUrl,
    submittedBy: c.submittedBy,
    createdAt: c.createdAt,
  };
}

function needDb(res) {
  if (!isConnected()) {
    res.status(503).json({ error: 'The database is still connecting — please try again in a moment.' });
    return true;
  }
  return false;
}

// Login: wrong PIN, missing PIN, or no PIN configured all answer the
// same 401 — never say which one it was.
router.post('/login', (req, res) => {
  const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
  const role = checkPin(pin);
  if (!role) {
    return res.status(401).json({ error: 'That PIN did not work.' });
  }
  return res.json({ token: signAdminToken(role), role });
});

router.get('/clips', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const rows = await Clip.find().sort({ createdAt: -1 }).limit(200).lean();
    return res.json(rows.map(publicClip));
  } catch (err) {
    console.error('[dolo45-clips] GET /api/admin/clips failed', err.message);
    return res.status(500).json({ error: 'Could not load clips right now.' });
  }
});

router.delete('/clips/:id', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const deleted = await Clip.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'That clip was not found.' });
    return res.json({ ok: true });
  } catch (err) {
    console.error('[dolo45-clips] DELETE /api/admin/clips failed', err.message);
    return res.status(500).json({ error: 'Could not delete that clip right now.' });
  }
});

module.exports = router;
