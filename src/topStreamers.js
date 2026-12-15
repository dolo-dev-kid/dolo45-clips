// Dolo45 Clips — Top 3 streamers engine.
//
// Finds the top live streamers across Twitch, YouTube and Kick in the
// popular games — GTA, Fortnite and Call of Duty first, plus whatever
// else is hot — ranks them by live viewers, takes the overall top 3,
// and pulls each one's best clips. Results refresh every 15 minutes.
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
  return {
    platform,
    name: String(fields.name || ''),
    game: String(fields.game || ''),
    viewers: toInt(fields.viewers, 0),
    focus: isFocusGame(fields.game),
    streamUrl: String(fields.streamUrl || ''),
    clips: Array.isArray(fields.clips) ? fields.clips : [],
  };
}

// Rank by live viewers, most first; focus games win ties. Take n.
function rankTopStreams(streams, n) {
  const sorted = [...streams].sort((a, b) => {
    if (b.viewers !== a.viewers) return b.viewers - a.viewers;
    if (b.focus !== a.focus) return b.focus ? 1 : -1;
    return String(a.name).localeCompare(String(b.name));
  });
  return sorted.slice(0, n || 3).map((s, i) => ({ ...s, rank: i + 1 }));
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
    // Clips only for the top 10 by viewers — keeps API calls bounded.
    const topRows = [...rows]
      .sort((a, b) => toInt(b.viewer_count, 0) - toInt(a.viewer_count, 0))
      .slice(0, 10);
    const started = daysAgoIso(7);
    const ended = new Date().toISOString();
    const clipsById = {};
    await Promise.all(topRows.map(async (row) => {
      try {
        const url = `https://api.twitch.tv/helix/clips?broadcaster_id=${encodeURIComponent(row.user_id)}&first=5&started_at=${encodeURIComponent(started)}&ended_at=${encodeURIComponent(ended)}`;
        const r = await fetchImpl(url, { headers });
        const b = await jsonOrThrow(r, 'Twitch clips');
        const clips = (Array.isArray(b.data) ? b.data : [])
          .sort((a, c) => toInt(c.view_count, 0) - toInt(a.view_count, 0))
          .map((c) => ({ title: String(c.title || ''), url: String(c.url || ''), views: toInt(c.view_count, 0) }));
        clipsById[row.user_id] = clips;
      } catch (e) {
        clipsById[row.user_id] = [];
      }
    }));
    const streams = topRows.map((row) => streamer('twitch', {
      name: row.user_name || row.user_login,
      game: row.game_name,
      viewers: row.viewer_count,
      streamUrl: `https://www.twitch.tv/${row.user_login}`,
      clips: clipsById[row.user_id] || [],
    }));
    return { platform: 'twitch', status: 'ok', detail: '', streams };
  } catch (err) {
    return { platform: 'twitch', status: 'error', detail: String(err.message || err), streams: [] };
  }
}

// --------------------------------------------------------------- YouTube
// Data API v3: search live videos per game, then read viewer counts.
const YOUTUBE_QUERIES = [
  { q: 'GTA V live', game: 'Grand Theft Auto V' },
  { q: 'Fortnite live', game: 'Fortnite' },
  { q: 'Call of Duty live', game: 'Call of Duty' },
  { q: 'gaming live stream', game: '' },
];

async function fetchYouTubeTop(cfg, fetchImpl) {
  if (!cfg.youtubeApiKey) {
    return { platform: 'youtube', status: 'not-configured', detail: 'Set YOUTUBE_API_KEY.', streams: [] };
  }
  try {
    const key = cfg.youtubeApiKey;
    const videoIds = [];
    const gameByVideo = {};
    for (const query of YOUTUBE_QUERIES) {
      const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&eventType=live&maxResults=10&q=${encodeURIComponent(query.q)}&key=${encodeURIComponent(key)}`;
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
        streamUrl: `https://www.youtube.com/watch?v=${v.id}`,
        clips: [],
      }));
      streams[streams.length - 1]._channelId = meta.channelId;
    }
    // Best clips = the channel's most-viewed recent videos, top 5 live
    // channels only (keeps quota low: one search call per channel).
    const topForClips = [...streams].sort((a, b) => b.viewers - a.viewers).slice(0, 5);
    await Promise.all(topForClips.map(async (s) => {
      try {
        const since = daysAgoIso(30);
        const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=${encodeURIComponent(s._channelId)}&order=viewCount&type=video&publishedAfter=${encodeURIComponent(since)}&maxResults=5&key=${encodeURIComponent(key)}`;
        const r = await fetchImpl(url);
        const b = await jsonOrThrow(r, 'YouTube channel videos');
        s.clips = (Array.isArray(b.items) ? b.items : [])
          .filter((it) => it.id && it.id.videoId)
          .map((it) => ({ title: String((it.snippet && it.snippet.title) || ''), url: `https://www.youtube.com/watch?v=${it.id.videoId}`, views: 0 }));
      } catch (e) {
        s.clips = [];
      }
      delete s._channelId;
    }));
    streams.forEach((s) => delete s._channelId);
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
      streamUrl: `https://kick.com/${(row.broadcaster && row.broadcaster.slug) || row.slug || ''}`,
      clips: [],
    }));
    return { platform: 'kick', status: 'ok', detail: 'Kick has no clips API — best clips link out to the streamer channel.', streams };
  } catch (err) {
    return { platform: 'kick', status: 'error', detail: String(err.message || err), streams: [] };
  }
}

// ----------------------------------------------------------------- Cache
let cache = { data: null, at: 0 };

function clearTopCache() {
  cache = { data: null, at: 0 };
}

// Runs every source, ranks across platforms, takes the top 3.
// fetchImpl defaults to global fetch; tests pass a stub.
async function getTopStreamers(cfg, fetchImpl, opts) {
  const fetchFn = fetchImpl || fetch;
  const force = Boolean(opts && opts.force);
  if (!force && cache.data && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;
  const results = await Promise.all([
    fetchTwitchTop(cfg, fetchFn),
    fetchYouTubeTop(cfg, fetchFn),
    fetchKickTop(cfg, fetchFn),
  ]);
  const all = results.flatMap((r) => r.streams);
  const top = rankTopStreams(all, 3);
  const data = {
    updatedAt: new Date().toISOString(),
    top,
    sources: results.map((r) => ({ platform: r.platform, status: r.status, detail: r.detail, streams: r.streams.length })),
  };
  cache = { data, at: Date.now() };
  return data;
}

module.exports = {
  CACHE_TTL_MS,
  isFocusGame,
  rankTopStreams,
  fetchTwitchTop,
  fetchYouTubeTop,
  fetchKickTop,
  getTopStreamers,
  clearTopCache,
};
