// Dolo45 Clips — a clips feed for Wesley Robinson (Dolo45).
// Post and find the best gaming clips, who to clip, and how
// clipping pays.
//
// Node + Express + MongoDB (Mongoose), same shape as the PG Skillet
// legacy page: the server starts and serves the page + /health even
// if Mongo is briefly down (never exit on a database hiccup). Clips
// live in Mongo (db 'dolo45-clips' on the shared Tap In Atlas
// cluster). Clips are LINKS only — no file uploads, Render's disk
// is ephemeral.
// Admin: Wesley signs in at /admin (starter PIN forces saving his
// own hashed PIN) and can remove clips. Tutorial: docs/TUTORIAL.md
// + first-visit onboarding on the homepage.
require('dotenv').config();
const express = require('express');
const path = require('path');
const cors = require('cors');
const config = require('./src/config');
const { connectDb, dbStatus } = require('./src/db');

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// /health and /api/health — db status, never crashes when Mongo is down.
function healthPayload() {
  return { ok: true, db: dbStatus(), app: 'dolo45-clips' };
}
app.get('/health', (req, res) => res.json(healthPayload()));
app.get('/api/health', (req, res) => res.json(healthPayload()));

app.use('/api', require('./src/routes/clips'));
app.use('/api', require('./src/routes/top'));
app.use('/api', require('./src/routes/agents'));
app.use('/api', require('./src/routes/publish'));
app.use('/api', require('./src/routes/profiles'));
app.use('/api', require('./src/routes/track'));
app.use('/api/admin', require('./src/routes/admin'));

// Admin page — explicit route so /admin serves admin.html
// (express.static would not map a bare /admin path to the file).
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Clipper profile page — /u/:name serves profile.html; the page
// itself loads the profile from /api/profiles/:name.
app.get('/u/:name', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'profile.html'));
});

app.get('/api/live/rooms', (req,res)=>res.json({rooms:require('./src/live').publicRooms()}));
app.get('/api/live/config', (req,res)=>res.json({turnConfigured:!!process.env.TURN_URL, restreamConfigured:require('./src/restream').restreamConfigured(), engine:'goin-global-webrtc'}));
// Page fallback — everything else serves the clips page.
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// JSON errors, never HTML stack traces.
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Bad JSON' });
  }
  console.error('server error', err);
  return res.status(500).json({ error: 'Something went wrong' });
});

// Start listening FIRST, then connect to Mongo in the background.
const httpServer = require('http').createServer(app);
require('./src/live').attachLive(httpServer);
const server = httpServer.listen(config.port, () => {
  console.log(`[dolo45-clips] listening on ${config.port}`);
  connectDb();
});

// Agent desk scheduler: Christy/Amber/Gunzz finder pass on a cadence.
// Only runs when Mongo is connected and at least one source key is
// set, so a keyless deploy never spams empty runs. AGENT_RUN_MINUTES=0
// disables it; the admin Run button always works.
if (config.agentRunMinutes > 0 && process.env.NODE_ENV !== 'test') {
  const { isConnected } = require('./src/db');
  const timer = setInterval(async () => {
    const hasSourceKey = config.twitchClientId || config.youtubeApiKey || config.kickClientId;
    if (!isConnected() || !hasSourceKey) return;
    try {
      const { runAgentDesk } = require('./src/agentDesk');
      const result = await runAgentDesk(config, { trigger: 'schedule' });
      console.log(`[dolo45-clips] agent run ${result.runId}: ${result.jobsCreated} jobs, ${result.whopJobsCreated} whop`);
    } catch (err) {
      console.error('[dolo45-clips] scheduled agent run failed', err.message);
    }
  }, config.agentRunMinutes * 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = { app, server };
