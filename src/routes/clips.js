// Dolo45 Clips — public clips API.
//   GET  /api/clips — newest first (max 200), filter ?gamer= ?game=
//   POST /api/clips — { title, gamer, game, clipUrl, submittedBy? }
//     clipUrl must be http(s) from YouTube, TikTok, or Twitch only —
//     anything else is a 400. Clips are links only, never uploads.
const express = require('express');
const { Clip } = require('../models');
const { isConnected } = require('../db');

const router = express.Router();

// Hosts a clip link may come from: youtube.com (any subdomain),
// youtu.be, tiktok.com (any subdomain), twitch.tv (any subdomain,
// which covers clips.twitch.tv).
function isAllowedClipHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return (
    host === 'youtu.be' ||
    host === 'youtube.com' || host.endsWith('.youtube.com') ||
    host === 'tiktok.com' || host.endsWith('.tiktok.com') ||
    host === 'twitch.tv' || host.endsWith('.twitch.tv')
  );
}

function isAllowedClipUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return isAllowedClipHost(url.hostname);
  } catch (e) {
    return false;
  }
}

// Case-insensitive exact match for the ?gamer= / ?game= filters.
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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

router.get('/clips', async (req, res) => {
  if (!isConnected()) {
    return res.status(503).json({ error: 'Clips are unavailable right now — please try again in a bit.' });
  }
  try {
    const query = {};
    if (typeof req.query.gamer === 'string' && req.query.gamer.trim()) {
      query.gamer = new RegExp(`^${escapeRegex(req.query.gamer.trim())}$`, 'i');
    }
    if (typeof req.query.game === 'string' && req.query.game.trim()) {
      query.game = new RegExp(`^${escapeRegex(req.query.game.trim())}$`, 'i');
    }
    const rows = await Clip.find(query).sort({ createdAt: -1 }).limit(200).lean();
    return res.json(rows.map(publicClip));
  } catch (err) {
    console.error('[dolo45-clips] GET /api/clips failed', err.message);
    return res.status(500).json({ error: 'Could not load clips right now.' });
  }
});

router.post('/clips', async (req, res) => {
  if (!isConnected()) {
    return res.status(503).json({ error: 'Clips are unavailable right now — please try again in a bit.' });
  }
  const body = req.body || {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const gamer = typeof body.gamer === 'string' ? body.gamer.trim() : '';
  const game = typeof body.game === 'string' ? body.game.trim() : '';
  const clipUrl = typeof body.clipUrl === 'string' ? body.clipUrl.trim() : '';
  const submittedBy = typeof body.submittedBy === 'string' && body.submittedBy.trim()
    ? body.submittedBy.trim() : 'Anonymous';

  if (!title || !gamer || !game || !clipUrl) {
    return res.status(400).json({ error: 'A clip needs a title, a gamer, a game, and a clip link.' });
  }
  if (title.length > 120) {
    return res.status(400).json({ error: 'Keep the title to 120 characters or fewer.' });
  }
  if (gamer.length > 80) {
    return res.status(400).json({ error: 'Keep the gamer name to 80 characters or fewer.' });
  }
  if (game.length > 80) {
    return res.status(400).json({ error: 'Keep the game name to 80 characters or fewer.' });
  }
  if (submittedBy.length > 80) {
    return res.status(400).json({ error: 'Keep your name to 80 characters or fewer.' });
  }
  if (clipUrl.length > 1000) {
    return res.status(400).json({ error: 'That clip link is too long.' });
  }
  if (!isAllowedClipUrl(clipUrl)) {
    return res.status(400).json({ error: 'The clip link must be a YouTube, TikTok, or Twitch link.' });
  }

  try {
    const saved = await Clip.create({ title, gamer, game, clipUrl, submittedBy });
    return res.status(201).json(publicClip(saved));
  } catch (err) {
    console.error('[dolo45-clips] POST /api/clips failed', err.message);
    return res.status(500).json({ error: 'Your clip did not save — please try again.' });
  }
});

module.exports = router;
