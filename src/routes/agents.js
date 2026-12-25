// Dolo45 Clips — agent desk API (Christy / Amber / Gunzz).
//   GET  /api/agents — agent lanes, categories, sample MP4s, Whop state
//   GET  /api/top25 — Top 25 live streamers in each of five categories
//   GET  /api/agent-clips?agent=christy — that agent's ranked clips
//   POST /api/admin/agents/run — one finder/publish/Whop pass (admin)
//   GET  /api/admin/agent-jobs — agent job queue (admin)
//   POST /api/admin/agent-jobs/:id/done — worker reports real result
//   POST /api/admin/agent-jobs/:id/fail — worker reports failure
//   GET  /api/whop/campaigns — registered campaigns + Whop state
//   POST /api/admin/whop/campaigns — register a joined campaign
//   GET  /api/admin/whop/discover — read Whop clipping bounties
const express = require('express');
const config = require('../config');
const { AgentJob, WhopCampaign } = require('../models');
const { isConnected } = require('../db');
const { requireAdmin } = require('../auth');
const { getTopStreamers } = require('../topStreamers');
const { publicAgents, publicCategories, bestScoredByCategory } = require('../agents');
const { runAgentDesk } = require('../agentDesk');
const { whopStatus, listWhopCampaigns } = require('../whop');
const { aiStatus, agentChat } = require('../ai');
const { summarize } = require('../analytics');
const { referralSummary } = require('../track');
const { Clip } = require('../models');
const { agentById } = require('../agents');

const router = express.Router();

const SAMPLE_CLIPS = [
  { agent: 'christy', title: 'Christy — Just Chatting / IRL lane', videoUrl: '/videos/christy.mp4', posterUrl: '/images/christy.jpg' },
  { agent: 'amber', title: 'Amber — Fortnite / Minecraft lane', videoUrl: '/videos/amber.mp4', posterUrl: '/images/amber.jpg' },
  { agent: 'gunzz', title: 'Gunzz — GTA / Call of Duty lane', videoUrl: '/videos/gunzz.mp4', posterUrl: '/images/gunzz.jpg' },
  { agent: 'destiny', title: 'Destiny — boss desk / Whop final call', videoUrl: '/videos/destiny.mp4', posterUrl: '/images/destiny.jpg' },
];

function needDb(res) {
  if (!isConnected()) {
    res.status(503).json({ error: 'The database is still connecting — please try again in a moment.' });
    return true;
  }
  return false;
}

function publicJob(j) {
  return {
    id: String(j._id), agent: j.agent, type: j.type, category: j.category,
    title: j.title, gamer: j.gamer, game: j.game, clipUrl: j.clipUrl,
    postedUrl: j.postedUrl, campaignId: j.campaignId, campaignTitle: j.campaignTitle,
    score: j.score, caption: j.caption, brief: j.brief, rightsStatus: j.rightsStatus,
    status: j.status, note: j.note, resultUrl: j.resultUrl, views: j.views || 0, revenueUsd: j.revenueUsd || 0,
    createdAt: j.createdAt, completedAt: j.completedAt,
  };
}

function publicCampaign(c) {
  return {
    id: String(c._id), campaignId: c.campaignId, title: c.title, url: c.url,
    category: c.category, keywords: c.keywords, rules: c.rules, minScore: c.minScore,
    joined: c.joined, rightsConfirmed: c.rightsConfirmed, active: c.active,
  };
}

router.get('/agents', (req, res) => {
  return res.json({
    agents: publicAgents(config),
    categories: publicCategories(),
    sampleClips: SAMPLE_CLIPS,
    whop: whopStatus(config),
    ai: aiStatus(config),
    honesty: 'Agents find real live streams/clips through official APIs and queue credited link posts plus original MP4 promos. No invented footage, no re-upload without permission.',
  });
});

router.get('/top25', async (req, res) => {
  try {
    const data = await getTopStreamers(config);
    const category = String(req.query.category || '');
    const categories = category ? data.categories.filter((c) => c.id === category) : data.categories;
    return res.json({
      updatedAt: data.updatedAt,
      categoryLimit: 25,
      categories,
      top25: data.top25,
      bestScored: bestScoredByCategory(data.categories).map((b) => ({
        category: b.category.id, agent: b.category.agent, streamer: b.streamer.name,
        platform: b.streamer.platform, viewers: b.streamer.viewers,
        clipTitle: b.clip.title, clipUrl: b.clip.url, score: b.score,
      })),
      sources: data.sources,
      honesty: data.honesty,
    });
  } catch (err) {
    console.error('[dolo45-clips] GET /api/top25 failed', err.message);
    return res.status(500).json({ error: 'Could not pull the Top 25 right now.' });
  }
});

router.get('/agent-clips', async (req, res) => {
  try {
    const agent = String(req.query.agent || '').toLowerCase();
    const data = await getTopStreamers(config);
    const categories = data.categories.filter((c) => !agent || c.agent === agent || c.supportAgent === agent);
    return res.json({ agent: agent || 'all', updatedAt: data.updatedAt, categories, sources: data.sources });
  } catch (err) {
    console.error('[dolo45-clips] GET /api/agent-clips failed', err.message);
    return res.status(500).json({ error: 'Could not pull agent clips right now.' });
  }
});


// Top 5 streamers in each of the top 5 games (Wesley's board).
router.get('/top5', async (req, res) => {
  try {
    const data = await getTopStreamers(config);
    return res.json({
      updatedAt: data.updatedAt,
      games: data.categories.map((c) => ({
        id: c.id, name: c.name, agent: c.agent, agentName: c.agentName,
        top5: (c.streamers || []).slice(0, 5),
      })),
      bestScored: bestScoredByCategory(data.categories).map((b) => ({
        category: b.category.id, agent: b.category.agent, streamer: b.streamer.name,
        platform: b.streamer.platform, viewers: b.streamer.viewers,
        clipTitle: b.clip.title, clipUrl: b.clip.url, score: b.score,
      })),
      sources: data.sources, honesty: data.honesty, ai: aiStatus(config),
    });
  } catch (err) {
    console.error('[dolo45-clips] GET /api/top5 failed', err.message);
    return res.status(500).json({ error: 'Could not pull the Top 5 right now.' });
  }
});

// Talk to an actual agent. Groq-powered when GROQ_API_KEY is set;
// labeled persona fallback until then.
const chatHits = new Map();
router.post('/agents/:id/chat', async (req, res) => {
  const agent = agentById(String(req.params.id || '').toLowerCase());
  if (!agent) return res.status(404).json({ error: 'That agent is not on this desk. Agents: christy, amber, gunzz, destiny.' });
  const message = String((req.body && req.body.message) || '').trim();
  if (!message) return res.status(400).json({ error: 'Say something to ' + agent.name + ' first.' });
  const key = req.ip || 'anon';
  const now = Date.now();
  const hits = (chatHits.get(key) || []).filter((t) => now - t < 60000);
  if (hits.length >= 20) return res.status(429).json({ error: 'Slow down a little — try again in a minute.' });
  hits.push(now); chatHits.set(key, hits);
  try {
    return res.json(await agentChat(config, agent.id, message));
  } catch (err) {
    console.error('[dolo45-clips] agent chat failed', err.message);
    return res.status(502).json({ error: agent.name + ' could not answer right now — check the Groq key in Render.' });
  }
});

// Whop submission queue — best-scored only, honest status.
router.get('/whop/queue', async (req, res) => {
  const base = { whop: whopStatus(config), queue: [] };
  if (!isConnected()) return res.json({ ...base, note: 'Database not connected — Whop queue unavailable until Mongo is attached.' });
  try {
    const rows = await AgentJob.find({ type: 'whop-submit' }).sort({ score: -1, createdAt: -1 }).limit(50).lean();
    return res.json({ ...base, queue: rows.map(publicJob) });
  } catch (err) {
    return res.status(500).json({ error: 'Could not load the Whop queue right now.' });
  }
});


// $500 goal progress (public, real numbers only).
router.get('/goal', async (req, res) => {
  if (!isConnected()) {
    return res.json({ goalUsd: 500, revenueUsd: 0, remainingUsd: 500, progressPct: 0,
      note: 'Database not connected — earnings unavailable until Mongo is attached. No demo numbers.' });
  }
  try {
    const [jobs, clips] = await Promise.all([
      AgentJob.find({}).lean(), Clip.find({}).select('_id').lean(),
    ]);
    const a = summarize(jobs, clips);
    return res.json({ goalUsd: a.goalUsd, revenueUsd: a.revenueUsd, remainingUsd: a.remainingUsd,
      progressPct: a.progressPct, totalViews: a.totalViews, whop: a.whop, honesty: a.honesty });
  } catch (err) {
    return res.status(500).json({ error: 'Could not load goal progress right now.' });
  }
});

// Admin analytics: earnings per clip / agent / platform / category,
// Whop views + revenue, $500 progress.
router.get('/admin/analytics', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const [jobs, clips] = await Promise.all([
      AgentJob.find({}).sort({ createdAt: -1 }).limit(1000).lean(),
      Clip.find({}).select('_id').lean(),
    ]);
    const out = summarize(jobs, clips);
    out.referrals = await referralSummary(req);
    return res.json(out);
  } catch (err) {
    console.error('[dolo45-clips] analytics failed', err.message);
    return res.status(500).json({ error: 'Could not load analytics right now.' });
  }
});

// Record REAL stats for a job (from Whop/platform dashboard).
router.post('/admin/agent-jobs/:id/stats', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  const views = Math.max(0, parseInt(req.body && req.body.views, 10) || 0);
  const revenueUsd = Math.max(0, Math.round((parseFloat(req.body && req.body.revenueUsd) || 0) * 100) / 100);
  try {
    const updated = await AgentJob.findByIdAndUpdate(req.params.id,
      { views, revenueUsd }, { returnDocument: 'after' });
    if (!updated) return res.status(404).json({ error: 'That agent job was not found.' });
    return res.json(publicJob(updated));
  } catch (err) {
    return res.status(500).json({ error: 'Could not save stats right now.' });
  }
});

router.post('/admin/agents/run', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const postedUrls = req.body && typeof req.body.postedUrls === 'object' ? req.body.postedUrls : {};
    const result = await runAgentDesk(config, { trigger: 'admin', force: true, postedUrls });
    return res.json(result);
  } catch (err) {
    console.error('[dolo45-clips] POST /api/admin/agents/run failed', err.message);
    return res.status(500).json({ error: 'Agent run failed — check the server log.' });
  }
});

router.get('/admin/agent-jobs', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const filter = {};
    if (req.query.agent) filter.agent = String(req.query.agent);
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.type) filter.type = String(req.query.type);
    const rows = await AgentJob.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    return res.json(rows.map(publicJob));
  } catch (err) {
    console.error('[dolo45-clips] GET /api/admin/agent-jobs failed', err.message);
    return res.status(500).json({ error: 'Could not load agent jobs right now.' });
  }
});

router.post('/admin/agent-jobs/:id/done', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const resultUrl = typeof req.body?.resultUrl === 'string' ? req.body.resultUrl.slice(0, 1000) : '';
    const postedUrl = typeof req.body?.postedUrl === 'string' ? req.body.postedUrl.slice(0, 1000) : '';
    if (!resultUrl && !postedUrl) {
      return res.status(400).json({ error: 'Give the real result/posted URL — a job is only done when it actually went out.' });
    }
    const updated = await AgentJob.findByIdAndUpdate(req.params.id, {
      status: 'done',
      resultUrl: resultUrl || postedUrl,
      ...(postedUrl ? { postedUrl } : {}),
      completedAt: new Date(),
      note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 500) : 'Done by agent/worker.',
    }, { returnDocument: 'after' });
    if (!updated) return res.status(404).json({ error: 'That agent job was not found.' });
    return res.json(publicJob(updated));
  } catch (err) {
    console.error('[dolo45-clips] POST agent-job done failed', err.message);
    return res.status(500).json({ error: 'Could not mark that job done right now.' });
  }
});

router.post('/admin/agent-jobs/:id/fail', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const updated = await AgentJob.findByIdAndUpdate(req.params.id, {
      status: 'failed',
      note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 500) : 'Failed.',
    }, { returnDocument: 'after' });
    if (!updated) return res.status(404).json({ error: 'That agent job was not found.' });
    return res.json(publicJob(updated));
  } catch (err) {
    console.error('[dolo45-clips] POST agent-job fail failed', err.message);
    return res.status(500).json({ error: 'Could not mark that job failed right now.' });
  }
});

router.get('/whop/campaigns', async (req, res) => {
  const base = { whop: whopStatus(config), campaigns: [] };
  if (!isConnected()) return res.json({ ...base, note: 'Database not connected — registered campaigns unavailable.' });
  try {
    const rows = await WhopCampaign.find({ active: true }).sort({ createdAt: -1 }).lean();
    return res.json({ ...base, campaigns: rows.map(publicCampaign) });
  } catch (err) {
    return res.status(500).json({ error: 'Could not load Whop campaigns right now.' });
  }
});

router.post('/admin/whop/campaigns', requireAdmin, async (req, res) => {
  if (needDb(res)) return;
  try {
    const b = req.body || {};
    if (!b.title) return res.status(400).json({ error: 'Campaign title is required.' });
    const created = await WhopCampaign.create({
      campaignId: String(b.campaignId || '').slice(0, 120),
      title: String(b.title).slice(0, 200),
      url: String(b.url || '').slice(0, 1000),
      category: String(b.category || '').slice(0, 60),
      keywords: String(b.keywords || '').slice(0, 300),
      rules: String(b.rules || '').slice(0, 2000),
      minScore: Math.max(0, Math.min(100, parseInt(b.minScore, 10) || config.whopMinScore)),
      joined: Boolean(b.joined),
      rightsConfirmed: Boolean(b.rightsConfirmed),
      active: b.active !== false,
    });
    return res.status(201).json(publicCampaign(created));
  } catch (err) {
    console.error('[dolo45-clips] POST whop campaign failed', err.message);
    return res.status(500).json({ error: 'Could not save that campaign right now.' });
  }
});

router.get('/admin/whop/discover', requireAdmin, async (req, res) => {
  try {
    return res.json(await listWhopCampaigns(config));
  } catch (err) {
    return res.status(500).json({ error: 'Whop discovery failed.' });
  }
});

module.exports = router;
module.exports.SAMPLE_CLIPS = SAMPLE_CLIPS;
