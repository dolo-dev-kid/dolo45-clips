// Dolo45 Clips — Top 3 streamers API.
//   GET  /api/top-streamers — the current top 3 (15-minute cache)
//   POST /api/admin/top-streamers/refresh — force a fresh pull (admin)
// With no API keys configured the endpoint answers honestly: an empty
// top list and every source 'not-configured'. It never invents data.
const express = require('express');
const config = require('../config');
const { getTopStreamers } = require('../topStreamers');
const { requireAdmin } = require('../auth');

const router = express.Router();

router.get('/top-streamers', async (req, res) => {
  try {
    const data = await getTopStreamers(config);
    return res.json(data);
  } catch (err) {
    console.error('[dolo45-clips] GET /api/top-streamers failed', err.message);
    return res.status(500).json({ error: 'Could not pull the top streamers right now.' });
  }
});

router.post('/admin/top-streamers/refresh', requireAdmin, async (req, res) => {
  try {
    const data = await getTopStreamers(config, undefined, { force: true });
    return res.json(data);
  } catch (err) {
    console.error('[dolo45-clips] POST /api/admin/top-streamers/refresh failed', err.message);
    return res.status(500).json({ error: 'Could not refresh the top streamers right now.' });
  }
});

module.exports = router;
