// Dolo45 Clips — admin API (Wesley, Dolo45, PIN at /admin).
//   POST   /api/admin/login — { pin } -> { token, mustChangePin }
//          (indefinite session; starter PIN forces a PIN change)
//   GET    /api/admin/session — { ok, mustChangePin }
//   POST   /api/admin/change-pin — { currentPin?, newPin } -> { token }
//   GET    /api/admin/clips — newest first
//   DELETE /api/admin/clips/:id
// Every route except login requires the admin JWT (see src/auth.js).
// The PIN is never logged and never echoed back.
const express = require('express');
const { Clip } = require('../models');
const { isConnected } = require('../db');
const { signAdminToken, requireAdmin, checkPin, validNewPin, savePin, pinMatches, getSetting, tooManyFailures, recordFailure, clearFailures } = require('../auth');
const { askTwin } = require('../twinAgent');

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

// Login: wrong/missing PIN answers one plain 401. Starter PIN
// signs in with mustChangePin:true and every other admin API stays
// locked (403 PIN_CHANGE_REQUIRED) until Wesley saves his own PIN.
router.post('/login', async (req, res) => {
  if (needDb(res)) return;
  const ip = req.ip || 'unknown';
  if (tooManyFailures(ip)) {
    return res.status(429).json({ error: 'Too many wrong PIN tries. Please wait 15 minutes and try again.' });
  }
  const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
  try {
    const result = await checkPin(pin);
    if (!result.ok) {
      recordFailure(ip);
      return res.status(401).json({ error: 'Wrong PIN. Please try again.' });
    }
    clearFailures(ip);
    return res.json({
      token: signAdminToken(result.setting),
      role: 'admin',
      mustChangePin: result.mustChangePin,
    });
  } catch (err) {
    console.error('[dolo45-clips] admin login failed', err.message);
    return res.status(500).json({ error: 'Could not sign in right now — please try again.' });
  }
});

router.get('/session', requireAdmin, (req, res) => {
  return res.json({ ok: true, role: 'admin', mustChangePin: Boolean(req.adminMustChangePin) });
});

// Change PIN: forced on first sign-in (starter session), voluntary
// after that (current PIN required). New PIN: 4-12 numbers, not the
// starter, not the same as current. Saved scrypt-hashed in Mongo;
// sessions rotate so older tokens stop working; fresh token back.
router.post('/change-pin', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  const newPin = typeof req.body?.newPin === 'string' ? req.body.newPin : '';
  const currentPin = typeof req.body?.currentPin === 'string' ? req.body.currentPin : '';
  if (!validNewPin(newPin)) {
    return res.status(400).json({ error: 'Choose a new PIN with 4 to 12 numbers. It cannot be the starter PIN.' });
  }
  try {
    const setting = await getSetting();
    if (!req.adminMustChangePin) {
      if (!pinMatches(currentPin, setting)) {
        return res.status(401).json({ error: 'Wrong PIN. Please try again.' });
      }
      if (pinMatches(newPin, setting)) {
        return res.status(400).json({ error: 'That is already your PIN. Choose a different one.' });
      }
    }
    const saved = await savePin(newPin);
    return res.json({ ok: true, token: signAdminToken(saved), role: 'admin', mustChangePin: false });
  } catch (err) {
    console.error('[dolo45-clips] change PIN failed', err.message);
    return res.status(500).json({ error: 'Could not save your new PIN right now — please try again.' });
  }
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

// POST /api/admin/twin-assist — "Ask Twin" for one clip. Admin-only;
// the Twin service token stays on the server. Body: { streamer,
// title, platform, game, clipUrl, campaignRules }. Twin's setup /
// unreachable states come back as honest JSON, never a crash.
router.post('/twin-assist', requireAdmin, async (req, res) => {
  const b = req.body || {};
  const clip = {
    streamer: String(b.streamer || '').slice(0, 120),
    title: String(b.title || '').slice(0, 300),
    platform: String(b.platform || '').slice(0, 60),
    game: String(b.game || '').slice(0, 120),
    clipUrl: String(b.clipUrl || '').slice(0, 1000),
    campaignRules: String(b.campaignRules || '').slice(0, 6000),
  };
  if (!clip.title && !clip.streamer) {
    return res.status(400).json({ error: 'Pick a clip first, then ask Twin.' });
  }
  try {
    return res.json(await askTwin(clip));
  } catch (err) {
    console.error('[dolo45-clips] POST /api/admin/twin-assist failed', err.message);
    return res.status(502).json({ error: 'Ask Twin hit a snag — try again in a moment.' });
  }
});

module.exports = router;
