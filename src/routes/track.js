// Dolo45 Clips — POST /api/track (public referral event beacon).
'use strict';

const express = require('express');
const { recordTrack } = require('../track');

const router = express.Router();

router.post('/track', async (req, res) => {
  const { type, ref, item, visitor } = req.body || {};
  const e = await recordTrack(type, ref, item, visitor);
  return res.json({ ok: true, ref: e.ref, type: e.type });
});

module.exports = router;
