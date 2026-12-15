// Dolo45 Clips — auto-publish API.
//   GET  /api/publish/channels — every channel + its status (public)
//   GET  /api/admin/publish-queue — pending/posted/failed jobs (admin)
//   POST /api/admin/publish/enqueue — queue the current top clips,
//        or one clip from the body { title, gamer, game, clipUrl }
//   POST /api/admin/publish/run — one publish pass (Discord posts
//        straight from the server; the rest stay queued for the
//        posting worker or for Wesley to connect)
//   POST /api/admin/publish/:id/done — worker marks a job posted
//   POST /api/admin/publish/:id/fail — worker marks a job failed
//        with a note
// A job is only ever marked posted when the post actually went out.
const express = require('express');
const config = require('../config');
const { PublishJob } = require('../models');
const { isConnected } = require('../db');
const { requireAdmin } = require('../auth');
const { getTopStreamers } = require('../topStreamers');
const { channelStatus, enqueueTopClips, enqueueClip, runPublishPass } = require('../publisher');

const router = express.Router();

function needDb(res) {
  if (!isConnected()) {
    res.status(503).json({ error: 'The database is still connecting — please try again in a moment.' });
    return true;
  }
  return false;
}

function publicJob(j) {
  return {
    id: String(j._id),
    title: j.title,
    gamer: j.gamer,
    game: j.game,
    clipUrl: j.clipUrl,
    channel: j.channel,
    status: j.status,
    note: j.note,
    postedAt: j.postedAt,
    createdAt: j.createdAt,
  };
}

router.get('/publish/channels', (req, res) => {
  return res.json(channelStatus(config));
});

router.get('/admin/publish-queue', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const rows = await PublishJob.find().sort({ createdAt: -1 }).limit(100).lean();
    return res.json(rows.map(publicJob));
  } catch (err) {
    console.error('[dolo45-clips] GET /api/admin/publish-queue failed', err.message);
    return res.status(500).json({ error: 'Could not load the publish queue right now.' });
  }
});

router.post('/admin/publish/enqueue', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const body = req.body || {};
    if (body.clipUrl && body.title && body.gamer && body.game) {
      const created = await enqueueClip({
        title: String(body.title).slice(0, 120),
        gamer: String(body.gamer).slice(0, 80),
        game: String(body.game).slice(0, 80),
        clipUrl: String(body.clipUrl).slice(0, 1000),
      });
      return res.json({ created, clips: 1 });
    }
    const data = await getTopStreamers(config);
    const result = await enqueueTopClips(data.top);
    return res.json(result);
  } catch (err) {
    console.error('[dolo45-clips] POST /api/admin/publish/enqueue failed', err.message);
    return res.status(500).json({ error: 'Could not queue clips right now.' });
  }
});

router.post('/admin/publish/run', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const result = await runPublishPass(config);
    return res.json(result);
  } catch (err) {
    console.error('[dolo45-clips] POST /api/admin/publish/run failed', err.message);
    return res.status(500).json({ error: 'Could not run the publish pass right now.' });
  }
});

router.post('/admin/publish/:id/done', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 300) : 'Posted by the worker.';
    const updated = await PublishJob.findByIdAndUpdate(
      req.params.id,
      { status: 'posted', postedAt: new Date(), note },
      { returnDocument: 'after' },
    );
    if (!updated) return res.status(404).json({ error: 'That publish job was not found.' });
    return res.json(publicJob(updated));
  } catch (err) {
    console.error('[dolo45-clips] POST /api/admin/publish/:id/done failed', err.message);
    return res.status(500).json({ error: 'Could not mark that job posted right now.' });
  }
});

router.post('/admin/publish/:id/fail', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 300) : 'Posting failed.';
    const updated = await PublishJob.findByIdAndUpdate(
      req.params.id,
      { status: 'failed', note },
      { returnDocument: 'after' },
    );
    if (!updated) return res.status(404).json({ error: 'That publish job was not found.' });
    return res.json(publicJob(updated));
  } catch (err) {
    console.error('[dolo45-clips] POST /api/admin/publish/:id/fail failed', err.message);
    return res.status(500).json({ error: 'Could not mark that job failed right now.' });
  }
});

module.exports = router;
