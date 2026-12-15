// Dolo45 Clips — clipper profiles API.
//   GET  /api/profiles — public profiles, newest first
//   GET  /api/profiles/:name — one profile + that clipper's clips
//   POST /api/profiles — create a profile { name, pin, bio?,
//        avatarUrl?, themeSongUrl?, themeSongTitle? }
//   PUT  /api/profiles/:name — edit it { pin, bio?, avatarUrl?,
//        themeSongUrl?, themeSongTitle? }
// A profile is a clipper's own customizable page: their profile
// picture and theme song, both links they pick themselves. Edits
// need the profile's own PIN (set at creation, stored as a scrypt
// hash — never plain text). The admin PIN is not involved here.
// Pictures and songs are LINKS only: no file uploads.
const express = require('express');
const crypto = require('node:crypto');
const { Clip, Profile } = require('../models');
const { isConnected } = require('../db');

const router = express.Router();

function needDb(res) {
  if (!isConnected()) {
    res.status(503).json({ error: 'The database is still connecting — please try again in a moment.' });
    return true;
  }
  return false;
}

function publicProfile(p) {
  return {
    name: p.name,
    bio: p.bio || '',
    avatarUrl: p.avatarUrl || '',
    themeSongUrl: p.themeSongUrl || '',
    themeSongTitle: p.themeSongTitle || '',
    createdAt: p.createdAt,
  };
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hashPin(pin, salt) {
  return crypto.scryptSync(pin, salt, 64).toString('hex');
}

function pinMatches(pin, profile) {
  try {
    const hash = Buffer.from(hashPin(pin, profile.pinSalt), 'hex');
    const expected = Buffer.from(profile.pinHash, 'hex');
    return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
  } catch (e) {
    return false;
  }
}

function validName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9 _.\-]{2,40}$/.test(name.trim());
}

function validPin(pin) {
  return typeof pin === 'string' && pin.length >= 4 && pin.length <= 32;
}

// Profile picture: an https image link (png/jpg/jpeg/webp/gif).
function isImageUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    return /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(url.pathname);
  } catch (e) {
    return false;
  }
}

// Theme song: an https link from a place that plays music.
function isSongUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return (
      host === 'youtu.be' ||
      host === 'youtube.com' || host.endsWith('.youtube.com') ||
      host === 'soundcloud.com' || host.endsWith('.soundcloud.com') ||
      host === 'bandlab.com' || host.endsWith('.bandlab.com') ||
      host === 'open.spotify.com' || host === 'spotify.com' || host.endsWith('.spotify.com')
    );
  } catch (e) {
    return false;
  }
}

function cleanFields(body) {
  const out = {};
  if (typeof body.bio === 'string') out.bio = body.bio.trim().slice(0, 200);
  if (typeof body.avatarUrl === 'string') out.avatarUrl = body.avatarUrl.trim().slice(0, 1000);
  if (typeof body.themeSongUrl === 'string') out.themeSongUrl = body.themeSongUrl.trim().slice(0, 1000);
  if (typeof body.themeSongTitle === 'string') out.themeSongTitle = body.themeSongTitle.trim().slice(0, 120);
  return out;
}

function validateFields(fields) {
  if (fields.avatarUrl && !isImageUrl(fields.avatarUrl)) {
    return 'The profile picture must be an https link to an image (png, jpg, webp or gif).';
  }
  if (fields.themeSongUrl && !isSongUrl(fields.themeSongUrl)) {
    return 'The theme song must be an https link from YouTube, SoundCloud, BandLab or Spotify.';
  }
  return null;
}

router.get('/profiles', async (req, res) => {
  if (needDb(res)) return;
  try {
    const rows = await Profile.find().sort({ createdAt: -1 }).limit(200).lean();
    return res.json(rows.map(publicProfile));
  } catch (err) {
    console.error('[dolo45-clips] GET /api/profiles failed', err.message);
    return res.status(500).json({ error: 'Could not load profiles right now.' });
  }
});

router.get('/profiles/:name', async (req, res) => {
  if (needDb(res)) return;
  try {
    const profile = await Profile.findOne({ nameKey: String(req.params.name || '').toLowerCase() }).lean();
    if (!profile) return res.status(404).json({ error: 'That profile was not found.' });
    // Their clips: anything submitted under this profile name.
    const clips = await Clip.find({ submittedBy: new RegExp(`^${escapeRegex(profile.name)}$`, 'i') })
      .sort({ createdAt: -1 }).limit(100).lean();
    return res.json({
      profile: publicProfile(profile),
      clips: clips.map((c) => ({
        id: String(c._id), title: c.title, gamer: c.gamer, game: c.game,
        clipUrl: c.clipUrl, submittedBy: c.submittedBy, createdAt: c.createdAt,
      })),
    });
  } catch (err) {
    console.error('[dolo45-clips] GET /api/profiles/:name failed', err.message);
    return res.status(500).json({ error: 'Could not load that profile right now.' });
  }
});

router.post('/profiles', async (req, res) => {
  if (needDb(res)) return;
  try {
    const body = req.body || {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const pin = typeof body.pin === 'string' ? body.pin : '';
    if (!validName(name)) return res.status(400).json({ error: 'A profile name needs 2–40 letters, numbers, spaces, dots, dashes or underscores.' });
    if (!validPin(pin)) return res.status(400).json({ error: 'Set a profile PIN of 4–32 characters — you will need it to edit your page.' });
    const fields = cleanFields(body);
    const bad = validateFields(fields);
    if (bad) return res.status(400).json({ error: bad });
    const nameKey = name.toLowerCase();
    const taken = await Profile.findOne({ nameKey }).lean();
    if (taken) return res.status(409).json({ error: 'That profile name is already taken.' });
    const salt = crypto.randomBytes(16).toString('hex');
    const created = await Profile.create({
      name, nameKey, pinSalt: salt, pinHash: hashPin(pin, salt), ...fields,
    });
    return res.status(201).json(publicProfile(created));
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'That profile name is already taken.' });
    console.error('[dolo45-clips] POST /api/profiles failed', err.message);
    return res.status(500).json({ error: 'Could not create that profile right now.' });
  }
});

router.put('/profiles/:name', async (req, res) => {
  if (needDb(res)) return;
  try {
    const body = req.body || {};
    const pin = typeof body.pin === 'string' ? body.pin : '';
    const profile = await Profile.findOne({ nameKey: String(req.params.name || '').toLowerCase() });
    if (!profile) return res.status(404).json({ error: 'That profile was not found.' });
    if (!pinMatches(pin, profile)) return res.status(401).json({ error: 'That profile PIN did not work.' });
    const fields = cleanFields(body);
    const bad = validateFields(fields);
    if (bad) return res.status(400).json({ error: bad });
    Object.assign(profile, fields);
    await profile.save();
    return res.json(publicProfile(profile));
  } catch (err) {
    console.error('[dolo45-clips] PUT /api/profiles/:name failed', err.message);
    return res.status(500).json({ error: 'Could not update that profile right now.' });
  }
});

module.exports = router;
