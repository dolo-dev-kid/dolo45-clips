// Dolo45 Clips — Top 25-by-category + Top 3 streamers engine.
//
// Finds live streamers across Twitch, YouTube and Kick, ranks the
// Top 25 in each of the five agent categories (GTA, Fortnite, Call
// of Duty/Warzone, Just Chatting/IRL, Minecraft), keeps the legacy
// overall Top 3, and pulls each ranked streamer's best existing
// clips where the platform API offers them. Christy, Amber and
// Gunzz are attached as the named agent lanes (see src/agents.js).
// Results are cached (default 15 minutes).
//
// HONEST LIMITS, stated in code so nobody forgets them:
// - Every source needs free API keys from Wesley's own accounts
//   (TWITCH_CLIENT_ID + TWITCH_CLIENT_SECRET, YOUTUBE_API_KEY,
//   KICK_CLIENT_ID + KICK_CLIENT_SECRET). With no keys a source
//   reports 'not-configured' and the Top 3 stays empty — this module
//   NEVER invents streamers, viewers or clips.
// - "Best clips" means the best clips that already exist: Twitch's
//   top clips for the streamer, YouTube's most-viewed recent videos
//   from the channel. The program cannot cut brand-new video out of
//   somebody else's raw stream — only the streamer (or someone they
//   approve) can create new clips.
// - Kick's official API has NO clips endpoint at all, so a Kick
//   streamer comes back with clips: [] and a link to their channel.
//   That is a Kick limit, not a bug in this file.
// - Discord has no public top-streamers list, so it is not a source
//   here at all — Discord is a publish destination (see publisher.js).
'use strict';

const { CATEGORIES, categoryForGame, agentById, captionFor, scoreClip } = require('./agents');

const CACHE_TTL_MS = 15 * 60 * 1000;

// Focus games first — GTA, Fortnite, Call of Duty — then anything else
// popular. A stream counts as focus when its game name matches.
const FOCUS_RE = /gta|grand theft auto|fortnite|call of duty|warzone|modern warfare|black ops/i;

function isFocusGame(name) {
  return FOCUS_RE.test(String(name || ''));
}

function toInt(v, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

// One streamer, one shape, whatever platform found them.
function streamer(platform, fields) {
  const category = categoryForGame(fields.game);
  return {
    platform,
    name: String(fields.name || ''),
    game: String(fields.game || ''),
    viewers: toInt(fields.viewers, 0),
    focus: isFocusGame(fields.game),
    category: category ? category.id : '',
    categoryName: category ? category.name : '',
    agent: category ? category.lead : '',
    supportAgent: category ? category.support : '',
    isLive: true,
    startedAt: fields.startedAt || null,
    thumbnailUrl: String(fields.thumbnailUrl || ''),
    streamUrl: String(fields.streamUrl || ''),
    clips: Array.isArray(fields.clips) ? fields.clips : [],
    // Found footage stays credited/linked. Re-uploading somebody
    // else's clip needs their or the campaign's permission first.
    rightsStatus: 'link-only-needs-permission-to-reupload',
    _broadcasterId: fields.broadcasterId || '',
    _channelId: fields.channelId || '',
  };
}

function bestClipOf(s, rank) {
  if (!s || !Array.isArray(s.clips) || !s.clips.length) return null;
  const clip = [...s.clips].sort((a, b) => toInt(b.views, 0) - toInt(a.views, 0))[0];
  return { ...clip, score: scoreClip({ ...s, rank: rank || s.rank || 25 }, clip), caption: captionFor(s, clip) };
}

function decorate(s, rank) {
  const { _broadcasterId, _channelId, ...rest } = s;
  return { ...rest, rank, bestClip: bestClipOf(s, rank) };
}

// Dedupe the same streamer reported twice by one platform, keeping
// the row with the most viewers (and any clips already pulled).
function dedupeStreams(streams) {
  const byKey = new Map();
  for (const s of streams) {
    const key = `${s.platform}:${String(s.name).toLowerCase()}`;
    const prev = byKey.get(key);
    if (!prev || s.viewers > prev.viewers || (!prev.clips.length && s.clips.length)) byKey.set(key, s);
  }
  return [...byKey.values()];
}

// Top 25 live streamers in each of the five agent categories.
function rankCategories(streams, limit) {
  const n = limit || 25;
  const all = dedupeStreams(streams);
  return CATEGORIES.map((cat) => {
    const rows = all
      .filter((s) => s.category === cat.id)
      .sort((a, b) => b.viewers - a.viewers || String(a.name).localeCompare(String(b.name)))
      .slice(0, n)
      .map((s, i) => decorate(s, i + 1));
    const lead = agentById(cat.lead);
    const support = agentById(cat.support);
    return {
      id: cat.id,
      name: cat.name,
      limit: n,
      count: rows.length,
      agent: cat.lead,
      agentName: lead ? lead.name : cat.lead,
      supportAgent: cat.support,
      supportAgentName: support ? support.name : cat.support,
      brief: cat.brief,
      streamers: rows,
    };
  });
}

// Rank by live viewers, most first; focus games win ties. Take n.
function rankTopStreams(streams, n) {
  const sorted = [...streams].sort((a, b) => {
    if (b.viewers !== a.viewers) return b.viewers - a.viewers;
    if (b.focus !== a.focus) return b.focus ? 1 : -1;
    return String(a.name).localeCompare(String(b.name));
  });
  return sorted.slice(0, n || 3).map((s, i) => decorate(s, i + 1));
}

function daysAgoIso(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

async function jsonOrThrow(res, what) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body && (body.message || body.error) ? String(body.message || body.error) : `HTTP ${res.status}`;
    throw new Error(`${what}: ${msg}`);
  }
  return body;
}

// ---------------------------------------------------------------- Twitch
// Helix, app access token (client credentials grant). No user login.
async function twitchAppToken(clientId, clientSecret, fetchImpl) {
  const res = await fetchImpl('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
    }).toString(),
  });
  const body = await jsonOrThrow(res, 'Twitch token');
  return body.access_token;
}

async function fetchTwitchTop(cfg, fetchImpl) {
  if (!cfg.twitchClientId || !cfg.twitchClientSecret) {
    return { platform: 'twitch', status: 'not-configured', detail: 'Set TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET.', streams: [] };
  }
  try {
    const token = await twitchAppToken(cfg.twitchClientId, cfg.twitchClientSecret, fetchImpl);
    const headers = { 'Client-Id': cfg.twitchClientId, Authorization: `Bearer ${token}` };
    const streamsRes = await fetchImpl('https://api.twitch.tv/helix/streams?first=100', { headers });
    const streamsBody = await jsonOrThrow(streamsRes, 'Twitch streams');
    const rows = Array.isArray(streamsBody.data) ? streamsBody.data : [];
    // Keep the full live list for Top 25-by-category ranking. Clips
    // are pulled afterwards, only for streamers who actually rank,
    // so API calls stay bounded (see enrichRankedClips).
    const streams = rows.map((row) => streamer('twitch', {
      name: row.user_name || row.user_login,
      game: row.game_name,
      viewers: row.viewer_count,
      startedAt: row.started_at || null,
      thumbnailUrl: String(row.thumbnail_url || '').replace('{width}', '640').replace('{height}', '360'),
      streamUrl: `https://www.twitch.tv/${row.user_login}`,
      broadcasterId: row.user_id || '',
      clips: [],
    }));
    return { platform: 'twitch', status: 'ok', detail: '', streams, _headers: headers };
  } catch (err) {
    return { platform: 'twitch', status: 'error', detail: String(err.message || err), streams: [] };
  }
}

// --------------------------------------------------------------- YouTube
// Data API v3: search live videos per game, then read viewer counts.
const YOUTUBE_QUERIES = CATEGORIES.map((c) => ({ q: c.youtubeQuery, game: c.name, category: c.id }));

async function fetchYouTubeTop(cfg, fetchImpl) {
  if (!cfg.youtubeApiKey) {
    return { platform: 'youtube', status: 'not-configured', detail: 'Set YOUTUBE_API_KEY.', streams: [] };
  }
  try {
    const key = cfg.youtubeApiKey;
    const videoIds = [];
    const gameByVideo = {};
    for (const query of YOUTUBE_QUERIES) {
      const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=live&maxResults=25&q=${encodeURIComponent(query.q)}&key=${encodeURIComponent(key)}`;
      const res = await fetchImpl(url);
      const body = await jsonOrThrow(res, 'YouTube search');
      for (const item of Array.isArray(body.items) ? body.items : []) {
        const vid = item.id && item.id.videoId;
        if (!vid || gameByVideo[vid]) continue;
        videoIds.push(vid);
        gameByVideo[vid] = { channelId: item.snippet.channelId, channelTitle: item.snippet.channelTitle, game: query.game };
      }
    }
    if (!videoIds.length) return { platform: 'youtube', status: 'ok', detail: '', streams: [] };
    const vidsRes = await fetchImpl(`https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,liveStreamingDetails&id=${videoIds.join(',')}&key=${encodeURIComponent(key)}`);
    const vidsBody = await jsonOrThrow(vidsRes, 'YouTube videos');
    const streams = [];
    for (const v of Array.isArray(vidsBody.items) ? vidsBody.items : []) {
      const live = v.liveStreamingDetails || {};
      const viewers = toInt(live.concurrentViewers, 0);
      const meta = gameByVideo[v.id] || {};
      const game = meta.game || (v.snippet && v.snippet.title) || '';
      streams.push(streamer('youtube', {
        name: meta.channelTitle || (v.snippet && v.snippet.channelTitle) || '',
        game,
        viewers,
        startedAt: live.actualStartTime || null,
        thumbnailUrl: (v.snippet && v.snippet.thumbnails && v.snippet.thumbnails.high && v.snippet.thumbnails.high.url) || '',
        streamUrl: `https://www.youtube.com/watch?v=${v.id}`,
        channelId: meta.channelId || '',
        clips: [],
      }));
    }
    // Best clips are pulled after ranking (enrichRankedClips).
    return { platform: 'youtube', status: 'ok', detail: '', streams };
  } catch (err) {
    return { platform: 'youtube', status: 'error', detail: String(err.message || err), streams: [] };
  }
}

// ------------------------------------------------------------------ Kick
// Official API: api.kick.com/public/v1, OAuth at id.kick.com.
// GET /livestreams?sort=viewer_count&limit=100 lists live streams.
// Kick has NO clips endpoint, so Kick streamers come back with
// clips: [] and the channel link — that is a Kick limit.
async function kickAppToken(clientId, clientSecret, fetchImpl) {
  const res = await fetchImpl('https://id.kick.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
    }).toString(),
  });
  const body = await jsonOrThrow(res, 'Kick token');
  return body.access_token;
}

async function fetchKickTop(cfg, fetchImpl) {
  if (!cfg.kickClientId || !cfg.kickClientSecret) {
    return { platform: 'kick', status: 'not-configured', detail: 'Set KICK_CLIENT_ID and KICK_CLIENT_SECRET.', streams: [] };
  }
  try {
    const token = await kickAppToken(cfg.kickClientId, cfg.kickClientSecret, fetchImpl);
    const res = await fetchImpl('https://api.kick.com/public/v1/livestreams?sort=viewer_count&limit=100', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await jsonOrThrow(res, 'Kick livestreams');
    const rows = Array.isArray(body.data) ? body.data : [];
    const streams = rows.slice(0, 100).map((row) => streamer('kick', {
      name: (row.broadcaster && row.broadcaster.username) || row.slug || '',
      game: (row.category && row.category.name) || '',
      viewers: row.viewer_count,
      startedAt: row.started_at || row.start_time || null,
      thumbnailUrl: (row.thumbnail && (row.thumbnail.src || row.thumbnail.url)) || '',
      streamUrl: `https://kick.com/${(row.broadcaster && row.broadcaster.slug) || row.slug || ''}`,
      clips: [],
    }));
    return { platform: 'kick', status: 'ok', detail: 'Kick has no clips API — best clips link out to the streamer channel.', streams };
  } catch (err) {
    return { platform: 'kick', status: 'error', detail: String(err.message || err), streams: [] };
  }
}

// ------------------------------------------------------- Clip enrich
// Pull best existing clips only for streamers who rank in a category
// Top 25, capped at the top 5 per category to bound API quota.
// Everyone else still carries their real live link. Kick has no
// clips API, so Kick rows keep clips: [] and link to the channel.
async function enrichRankedClips(cfg, fetchFn, results, all, categories) {
  const selected = new Map();
  for (const cat of categories) {
    for (const row of cat.streamers.slice(0, 5)) {
      selected.set(`${row.platform}:${String(row.name).toLowerCase()}`, row);
    }
  }
  const twitch = results.find((r) => r.platform === 'twitch');
  const started = daysAgoIso(7);
  const ended = new Date().toISOString();
  await Promise.all(all
    .filter((s) => selected.has(`${s.platform}:${String(s.name).toLowerCase()}`))
    .map(async (s) => {
      try {
        if (s.platform === 'twitch' && s._broadcasterId && twitch && twitch._headers) {
          const url = `https://api.twitch.tv/helix/clips?broadcaster_id=${encodeURIComponent(s._broadcasterId)}&first=5&started_at=${encodeURIComponent(started)}&ended_at=${encodeURIComponent(ended)}`;
          const r = await fetchFn(url, { headers: twitch._headers });
          const b = await jsonOrThrow(r, 'Twitch clips');
          s.clips = (Array.isArray(b.data) ? b.data : [])
            .sort((a, c) => toInt(c.view_count, 0) - toInt(a.view_count, 0))
            .map((c) => ({ title: String(c.title || ''), url: String(c.url || ''), views: toInt(c.view_count, 0), thumbnailUrl: String(c.thumbnail_url || '') }));
        } else if (s.platform === 'youtube' && s._channelId && cfg.youtubeApiKey) {
          const since = daysAgoIso(30);
          const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=${encodeURIComponent(s._channelId)}&order=viewCount&type=video&publishedAfter=${encodeURIComponent(since)}&maxResults=5&key=${encodeURIComponent(cfg.youtubeApiKey)}`;
          const r = await fetchFn(url);
          const b = await jsonOrThrow(r, 'YouTube channel videos');
          s.clips = (Array.isArray(b.items) ? b.items : [])
            .filter((it) => it.id && it.id.videoId)
            .map((it) => ({ title: String((it.snippet && it.snippet.title) || ''), url: `https://www.youtube.com/watch?v=${it.id.videoId}`, views: 0 }));
        }
      } catch (e) {
        s.clips = s.clips || [];
      }
    }));
}

// ----------------------------------------------------------------- Cache
let cache = { data: null, at: 0 };

function clearTopCache() {
  cache = { data: null, at: 0 };
}

// Runs every source, ranks Top 25 per agent category plus the legacy
// overall Top 3. With no keys every source reports not-configured
// and every list is honestly empty.
async function getTopStreamers(cfg, fetchImpl, opts) {
  const fetchFn = fetchImpl || fetch;
  const force = Boolean(opts && opts.force);
  const ttl = (cfg && cfg.topCacheMinutes ? cfg.topCacheMinutes * 60 * 1000 : CACHE_TTL_MS);
  if (!force && cache.data && Date.now() - cache.at < ttl) return cache.data;
  const results = await Promise.all([
    fetchTwitchTop(cfg, fetchFn),
    fetchYouTubeTop(cfg, fetchFn),
    fetchKickTop(cfg, fetchFn),
  ]);
  const all = dedupeStreams(results.flatMap((r) => r.streams));
  const preliminary = rankCategories(all, 25);
  await enrichRankedClips(cfg, fetchFn, results, all, preliminary);
  const categories = rankCategories(all, 25);
  const top25 = rankTopStreams(all, 25);
  const top = top25.slice(0, 3);
  const data = {
    updatedAt: new Date().toISOString(),
    top,
    top25,
    categories,
    categoryLimit: 25,
    sources: results.map((r) => ({ platform: r.platform, status: r.status, detail: r.detail, streams: r.streams.length })),
    honesty: 'Live rows and clips come from official Twitch/YouTube/Kick APIs only. No keys = empty lists, never invented streamers or footage. Found clips are credited links; re-upload needs permission.',
  };
  cache = { data, at: Date.now() };
  return data;
}

module.exports = {
  CACHE_TTL_MS,
  isFocusGame,
  streamer,
  rankTopStreams,
  rankCategories,
  dedupeStreams,
  bestClipOf,
  fetchTwitchTop,
  fetchYouTubeTop,
  fetchKickTop,
  getTopStreamers,
  clearTopCache,
};
