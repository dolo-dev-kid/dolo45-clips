// Dolo45 Clips — auto-publish.
//
// Takes the top clips and publishes them to Wesley's channels.
// The app owns the QUEUE (what goes where, and whether it went out);
// the actual posting happens two ways:
//   - Direct from this server: Discord, by webhook. That is the only
//     channel the app can post to with no browser and no OAuth dance.
//   - By Wesley's workers (the same browser/CLI rotation that already
//     posts his spotlights): Facebook personal, Facebook Pages, TikTok,
//     Instagram, YouTube, Tap In, Twitch. Those jobs sit in the queue
//     as 'pending' with a note saying how they go out, and the worker
//     marks them posted through /api/admin/publish/:id/done.
//
// HONEST LIMITS:
// - YouTube / TikTok / Instagram / Facebook Pages need OAuth tokens
//   from Wesley's own accounts (one-time connect each). Until a token
//   is set the channel reports 'needs-setup' and nothing is attempted.
// - Facebook personal profiles have NO posting API at all — that
//   channel only ever goes out through the browser worker.
// - Twitch has NO public API to publish a clip or a video to a
//   channel. Clips can only be made from your own live stream. So
//   Twitch is 'not-supported' for publishing other streamers' clips —
//   the program does not pretend otherwise.
'use strict';

const { PublishJob } = require('./models');

// Wesley's channels, in the order the page lists them.
const CHANNELS = [
  { id: 'youtube', name: 'YouTube — Dolo45', needs: 'YOUTUBE_REFRESH_TOKEN', note: 'Needs Wesley’s YouTube connect (OAuth) before the app can upload as Dolo45.' },
  { id: 'tiktok', name: 'TikTok — @dolo45_music', needs: 'TIKTOK_ACCESS_TOKEN', note: 'Needs Wesley’s TikTok connect (Content Posting API) before the app can post.' },
  { id: 'instagram', name: 'Instagram — @nho_life_dolo45', needs: 'INSTAGRAM_ACCESS_TOKEN', note: 'Needs Wesley’s Instagram connect (Graph API, Business/Creator account) before the app can post Reels.' },
  { id: 'facebook-page', name: 'Facebook Page — Dolo45', needs: 'FACEBOOK_PAGE_TOKEN', note: 'Needs Wesley’s Page token before the app can post video to the Page.' },
  { id: 'facebook-fans', name: 'Facebook Page — Dolo45 Fans', needs: 'FACEBOOK_PAGE_TOKEN', note: 'Needs Wesley’s Page token before the app can post video to the Fans page.' },
  { id: 'facebook-personal', name: 'Facebook — Wesley Robinson (personal)', worker: true, note: 'No Facebook API exists for personal profiles — this goes out through the posting worker, same as the spotlight rotation.' },
  { id: 'twitch', name: 'Twitch', supported: false, note: 'Twitch has no public API to publish a clip or video to a channel — clips can only be made from your own live stream.' },
  { id: 'discord', name: 'Discord — Dolo45 Clips server', needs: 'DISCORD_WEBHOOK_URL', note: 'Posts straight from the app once the server webhook URL is set.' },
  { id: 'tapin', name: 'Tap In Feed — Dolo45', worker: true, note: 'Goes out through the posting worker, same as the spotlight rotation and the PG drip.' },
];

function publishableChannels() {
  return CHANNELS.filter((c) => c.supported !== false);
}

function channelStatus(cfg) {
  return CHANNELS.map((c) => {
    if (c.supported === false) return { id: c.id, name: c.name, status: 'not-supported', note: c.note };
    if (c.worker) return { id: c.id, name: c.name, status: 'worker', note: c.note };
    if (c.needs && !cfg[camelNeed(c.needs)]) return { id: c.id, name: c.name, status: 'needs-setup', note: c.note };
    return { id: c.id, name: c.name, status: 'ready', note: c.id === 'discord' ? 'Posts straight from the app.' : 'Token is set — ready to post.' };
  });
}

// Env var names map to config keys: DISCORD_WEBHOOK_URL -> discordWebhookUrl, etc.
function camelNeed(envName) {
  const map = {
    YOUTUBE_REFRESH_TOKEN: 'youtubeRefreshToken',
    TIKTOK_ACCESS_TOKEN: 'tiktokAccessToken',
    INSTAGRAM_ACCESS_TOKEN: 'instagramAccessToken',
    FACEBOOK_PAGE_TOKEN: 'facebookPageToken',
    DISCORD_WEBHOOK_URL: 'discordWebhookUrl',
    TAP_IN_TOKEN: 'tapInToken',
  };
  return map[envName] || envName;
}

// Queue the best clip of each top streamer for every publishable
// channel. Skips a (clip, channel) pair that already has a pending job.
// Returns how many jobs were created.
async function enqueueTopClips(top) {
  const clips = (Array.isArray(top) ? top : [])
    .filter((s) => Array.isArray(s.clips) && s.clips.length)
    .map((s) => ({ title: s.clips[0].title, gamer: s.name, game: s.game, clipUrl: s.clips[0].url }));
  let created = 0;
  for (const clip of clips) {
    for (const channel of publishableChannels()) {
      const existing = await PublishJob.findOne({ clipUrl: clip.clipUrl, channel: channel.id, status: 'pending' }).lean();
      if (existing) continue;
      await PublishJob.create({ ...clip, channel: channel.id, status: 'pending', note: '' });
      created += 1;
    }
  }
  return { created, clips: clips.length };
}

// Queue one clip (from the feed, or anywhere) for every channel.
async function enqueueClip(clip) {
  let created = 0;
  for (const channel of publishableChannels()) {
    const existing = await PublishJob.findOne({ clipUrl: clip.clipUrl, channel: channel.id, status: 'pending' }).lean();
    if (existing) continue;
    await PublishJob.create({ ...clip, channel: channel.id, status: 'pending', note: '' });
    created += 1;
  }
  return created;
}

const WHOP_CLIXMAS_URL = 'https://contentrewards.com/c/campaigns/78632a7e-a207-495a-aeae-aecaad4fa3c3';

// Run one publish pass over pending jobs. Only 'ready' channels that
// the server can post to directly are attempted here (Discord webhook).
// Everything else is left pending with a note — counted as skipped —
// so nothing is ever marked posted that did not actually go out.
async function runPublishPass(cfg, fetchImpl) {
  const fetchFn = fetchImpl || fetch;
  const jobs = await PublishJob.find({ status: 'pending' }).sort({ createdAt: 1 }).limit(50).lean();
  let attempted = 0;
  let posted = 0;
  let failed = 0;
  let skipped = 0;
  for (const job of jobs) {
    const channel = CHANNELS.find((c) => c.id === job.channel);
    if (!channel || channel.supported === false) {
      await PublishJob.findByIdAndUpdate(job._id, { status: 'skipped', note: 'Channel cannot publish clips.' });
      skipped += 1;
      continue;
    }
    if (channel.id === 'discord') {
      if (!cfg.discordWebhookUrl) {
        skipped += 1;
        continue;
      }
      attempted += 1;
      try {
        const text = `🔥 ${job.gamer} — ${job.title}\nWatch the clip: ${job.clipUrl}\nGet paid pushing clips: ${WHOP_CLIXMAS_URL}`;
        const res = await fetchFn(cfg.discordWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: text }),
        });
        if (!res.ok) throw new Error(`Discord webhook HTTP ${res.status}`);
        await PublishJob.findByIdAndUpdate(job._id, { status: 'posted', postedAt: new Date(), note: 'Posted to Discord by webhook.' });
        posted += 1;
      } catch (err) {
        await PublishJob.findByIdAndUpdate(job._id, { status: 'failed', note: String(err.message || err).slice(0, 200) });
        failed += 1;
      }
      continue;
    }
    // Worker channels and OAuth channels: not attempted by this pass.
    skipped += 1;
  }
  return { attempted, posted, failed, skipped, jobs: jobs.length };
}

module.exports = {
  CHANNELS,
  WHOP_CLIXMAS_URL,
  publishableChannels,
  channelStatus,
  enqueueTopClips,
  enqueueClip,
  runPublishPass,
};
