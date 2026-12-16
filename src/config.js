// Dolo45 Clips — config. Port = PORT or 3000; db name via
// MONGO_DB_NAME, default 'dolo45-clips' on the shared Tap In Atlas
// cluster.
//
// Clips admin (Wesley, Dolo45): CLIPS_ADMIN_PIN is the personal PIN
// he signs in with at /admin. There is NO working default — if the
// PIN is unset, admin login is refused outright (see src/auth.js).
// JWT_SECRET signs the admin session token; set a fresh random one in
// production, never reuse another app's secret.
function envInt(name, fallback) {
  const v = parseInt(process.env[name], 10);
  return Number.isFinite(v) ? v : fallback;
}

const config = {
  port: envInt('PORT', 3000),
  mongoUri: process.env.MONGODB_URI || '',
  mongoDbName: process.env.MONGO_DB_NAME || 'dolo45-clips',
  publicUrl: (process.env.PUBLIC_URL || 'https://dolo45-clips.onrender.com').replace(/\/$/, ''),
  adminPin: process.env.CLIPS_ADMIN_PIN || '',
  jwtSecret: process.env.JWT_SECRET || 'dolo45-clips-dev-secret-change-me',
  jwtExpiresIn: '7d',
  // Top 3 streamers engine — free API keys from Wesley's own accounts.
  // With none set, /api/top-streamers answers honestly with an empty
  // top list and every source 'not-configured'; nothing is faked.
  twitchClientId: process.env.TWITCH_CLIENT_ID || '',
  twitchClientSecret: process.env.TWITCH_CLIENT_SECRET || '',
  youtubeApiKey: process.env.YOUTUBE_API_KEY || '',
  kickClientId: process.env.KICK_CLIENT_ID || '',
  kickClientSecret: process.env.KICK_CLIENT_SECRET || '',
  // Auto-publish — one token per channel, each from Wesley's own
  // account. Discord is the only channel the server posts to directly
  // (webhook); the rest go out through the posting worker or after
  // Wesley connects the channel (see src/publisher.js).
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || '',
  tapInBaseUrl: (process.env.TAP_IN_BASE_URL || 'https://tap-in-cakt.onrender.com').replace(/\/$/, ''),
  tapInToken: process.env.TAP_IN_TOKEN || '',
  youtubeRefreshToken: process.env.YOUTUBE_REFRESH_TOKEN || '',
  tiktokAccessToken: process.env.TIKTOK_ACCESS_TOKEN || '',
  instagramAccessToken: process.env.INSTAGRAM_ACCESS_TOKEN || '',
  facebookPageToken: process.env.FACEBOOK_PAGE_TOKEN || '',
  // Twin Agent ("Ask Twin") — Wesley's own agent service. The token
  // must match SERVICE_TOKEN on twin-agent; it is only ever sent
  // server-to-server, never to the browser.
  twinAgentUrl: (process.env.TWIN_AGENT_URL || 'https://twin-agent-v8yg.onrender.com').replace(/\/$/, ''),
  twinAgentToken: process.env.TWIN_AGENT_TOKEN || '',
};

if (!config.mongoUri) console.warn('[dolo45-clips] WARNING: MONGODB_URI is not set');
if (!config.adminPin) console.warn('[dolo45-clips] WARNING: CLIPS_ADMIN_PIN is not set — clips admin login is disabled until Wesley sets one');
if (!config.twitchClientId && !config.youtubeApiKey && !config.kickClientId) console.warn('[dolo45-clips] WARNING: no streamer API keys set — the Top 3 section shows setup until Twitch, YouTube or Kick keys are added');
if (config.jwtSecret === 'dolo45-clips-dev-secret-change-me') {
  console.warn('[dolo45-clips] WARNING: using dev JWT_SECRET — set a real one in production');
}

module.exports = config;
