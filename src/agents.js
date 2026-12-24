// Dolo45 Clips — Christy / Amber / Gunzz / Destiny agent clip desk.
// Personas merged in from their agent repos (Christy, Amber in
// twin-agent-os, Gunzz, Destiny); src/ai.js powers them with Groq.
//
// The three agents are attached as named lanes in this app. They find
// and rank REAL live streams and clips that already exist on Twitch,
// YouTube and Kick (official APIs only), write the caption/brief, and
// queue the post. They do not invent streamers, viewers, clips or
// "live footage", and they do not download or re-upload somebody
// else's video: a found clip is posted as a credited link unless
// Wesley has the streamer's/campaign's permission recorded.
//
// Original promo footage is a separate job type: the app creates a
// brief for an original Legendary Legacy promo (agent on camera, own
// brand, own music) and a media worker/agent generates it, then
// marks the job done with the real result URL. Until a worker marks
// it done, the job honestly stays pending — nothing is faked.
'use strict';

const CATEGORIES = [
  {
    id: 'gta',
    name: 'GTA / GTA VI',
    match: /gta|grand theft auto/i,
    youtubeQuery: 'GTA V live stream',
    lead: 'gunzz',
    support: 'christy',
    brief: 'City chaos, RP moments and GTA VI hype — Gunzz leads, Christy checks the caption and credit.',
  },
  {
    id: 'fortnite',
    name: 'Fortnite',
    match: /fortnite/i,
    youtubeQuery: 'Fortnite live stream',
    lead: 'amber',
    support: 'gunzz',
    brief: 'Clutches, Victory Royales and skin drops — Amber leads the trend watch, Gunzz checks gameplay quality.',
  },
  {
    id: 'call-of-duty',
    name: 'Call of Duty / Warzone',
    match: /call of duty|warzone|modern warfare|black ops/i,
    youtubeQuery: 'Call of Duty Warzone live stream',
    lead: 'gunzz',
    support: 'amber',
    brief: 'Warzone wins, snipes and rage-quit gold — Gunzz leads, Amber checks what will travel.',
  },
  {
    id: 'just-chatting-irl',
    name: 'Just Chatting / IRL',
    match: /just chatting|irl|talk shows?|podcasts?/i,
    youtubeQuery: 'IRL live stream just chatting',
    lead: 'christy',
    support: 'amber',
    brief: 'Reactions, IRL chaos and talk moments — Christy leads community/caption, Amber checks the hook.',
  },
  {
    id: 'minecraft',
    name: 'Minecraft',
    match: /minecraft/i,
    youtubeQuery: 'Minecraft live stream',
    lead: 'amber',
    support: 'christy',
    brief: 'Builds, SMP drama and speedruns — Amber leads, Christy keeps it family/caption clean.',
  },
];

const AGENTS = [
  {
    id: 'christy',
    name: 'Christy',
    role: 'Community, captions & credit',
    lanes: ['just-chatting-irl'],
    supportLanes: ['gta', 'minecraft'],
    serviceUrlEnv: 'CHRISTY_AGENT_URL',
    defaultServiceUrl: 'https://christy-73pc.onrender.com',
    webhookEnv: 'CHRISTY_AGENT_WEBHOOK_URL',
    persona: 'You are Christy: beautiful white woman, blue-grey eyes, long wavy burgundy hair, shoulder tattoo, Southern soft-spoken charm, Legendary Legacy merch and jewelry concierge. You sell trust — honest captions, credit, customer care.',
    job: 'Finds Just Chatting/IRL moments, writes the caption, checks credit and campaign rules before anything posts.',
  },
  {
    id: 'amber',
    name: 'Amber',
    role: 'Trend watch & best-clip picker',
    lanes: ['fortnite', 'minecraft'],
    supportLanes: ['call-of-duty', 'just-chatting-irl'],
    serviceUrlEnv: 'AMBER_AGENT_URL',
    defaultServiceUrl: 'https://amber-s45i.onrender.com',
    webhookEnv: 'AMBER_AGENT_WEBHOOK_URL',
    persona: 'You are Amber: crowned queen of Legendary Legacy, black-and-gold quilted leather, diamond RNO/FSO chains, classy stylish urban. You spot trends first and pick the clip that will travel.',
    job: 'Watches Fortnite and Minecraft, ranks what is hot, and picks the clip most likely to travel.',
  },
  {
    id: 'gunzz',
    name: 'Gunzz',
    role: 'Gameplay scout & quality check',
    lanes: ['gta', 'call-of-duty'],
    supportLanes: ['fortnite'],
    serviceUrlEnv: 'GUNZZ_AGENT_URL',
    defaultServiceUrl: 'https://gunzz.onrender.com',
    webhookEnv: 'GUNZZ_AGENT_WEBHOOK_URL',
    persona: 'You are Gunzz: crowned prince of Legendary Legacy, quilted jacket, dragon pants, Wesley his son in the family and there since the beginning. You scout gameplay hard and reject weak clips.',
    job: 'Scouts GTA and Call of Duty/Warzone live rooms, ranks by viewers, and rejects weak or fake-looking clips.',
  },
  {
    id: 'destiny',
    name: 'Destiny',
    role: 'Boss desk, Whop & final call',
    lanes: ['just-chatting-irl', 'gta', 'fortnite', 'call-of-duty', 'minecraft'],
    supportLanes: [],
    serviceUrlEnv: 'DESTINY_AGENT_URL',
    defaultServiceUrl: 'https://destiny-9qy7.onrender.com',
    webhookEnv: 'DESTINY_AGENT_WEBHOOK_URL',
    persona: 'You are Destiny: El Salvadoran woman with green eyes, black-and-gold Legendary Legacy/RNO/FSO merch, diamond DESTINY chain, Wesley his best friend and personal assistant. English with some Spanish mixed in; call Wesley mi corazón. You run the desk and make the final Whop call.',
    job: 'Runs the whole desk: final best-clip call across all five games, Whop submission gate, and posting schedule.',
  },
];

function categoryForGame(game) {
  const text = String(game || '');
  return CATEGORIES.find((c) => c.match.test(text)) || null;
}

function agentById(id) {
  return AGENTS.find((a) => a.id === id) || null;
}

function publicAgents(cfg) {
  return AGENTS.map((a) => ({
    id: a.id,
    name: a.name,
    role: a.role,
    job: a.job,
    lanes: a.lanes,
    supportLanes: a.supportLanes,
    serviceUrl: (cfg && cfg.agentUrls && cfg.agentUrls[a.id]) || a.defaultServiceUrl,
    // Honest state: a webhook means assignments can be pushed to the
    // agent service; without one, jobs wait in this app's queue for
    // the agent/worker to pull. The lane itself works either way.
    dispatch: cfg && cfg.agentWebhooks && cfg.agentWebhooks[a.id] ? 'webhook-configured' : 'queue-pull',
  }));
}

function publicCategories() {
  return CATEGORIES.map((c) => ({
    id: c.id,
    name: c.name,
    lead: c.lead,
    support: c.support,
    brief: c.brief,
    limit: 25,
  }));
}

// Caption the assigned agent posts with a found clip. Credit first,
// link to the original, no claim that Dolo45 owns the footage.
function captionFor(streamer, clip) {
  const who = streamer.name || 'Streamer';
  const game = streamer.game || 'live';
  const title = (clip && clip.title) || 'best moment';
  return `🔥 ${who} — ${title} (${game}) via ${streamer.platform}. Full clip: ${clip ? clip.url : streamer.streamUrl} — credit to ${who}. Found by the Dolo45 Clips agent desk. #Dolo45Clips #LegendaryLegacy`;
}

// Brief for an ORIGINAL promo the agent generates (own brand footage,
// not somebody else's stream). A worker generates it and reports the
// real result URL back through the agent-jobs API.
function promoBriefFor(agent, category, streamer) {
  return [
    `Original 15-30s vertical promo, ${agent.name} on camera in black-and-gold Legendary Legacy drip with ${agent.name.toUpperCase()} chain.`,
    `Hook: "${streamer.name} is live in ${category.name} right now — Dolo45 Clips found the moment."`,
    'Show the Dolo45 Clips name and Pittsburgh black-and-gold throne style. Own music only.',
    'Do NOT recreate, imitate or pass off the streamer’s footage as ours; this promo points viewers to the credited original clip.',
  ].join(' ');
}

// 0-100 clip score. Only the best-scored clip per category is ever
// queued for Whop, and only at/above the campaign minimum. Views and
// live viewers are log-scaled so one mega-streamer cannot drown the
// ranking; rank and having a real clip link add the rest.
function scoreClip(streamer, clip) {
  if (!streamer || !clip || !clip.url) return 0;
  const views = Math.max(0, Number(clip.views) || 0);
  const viewers = Math.max(0, Number(streamer.viewers) || 0);
  const rank = Math.max(1, Number(streamer.rank) || 25);
  let score = 0;
  score += Math.min(40, Math.log10(views + 1) * 8);       // clip views
  score += Math.min(30, Math.log10(viewers + 1) * 6);     // live viewers
  score += Math.max(0, 20 - (rank - 1));                  // category rank
  score += streamer.category ? 10 : 0;                    // in a lane
  return Math.round(Math.min(100, score));
}

// Best scored clip in each category (one per category, never a pile).
function bestScoredByCategory(categories) {
  const out = [];
  for (const cat of categories || []) {
    let best = null;
    for (const streamer of cat.streamers || []) {
      const clip = streamer.bestClip;
      if (!clip || !clip.url) continue;
      const score = scoreClip(streamer, clip);
      if (!best || score > best.score) best = { category: cat, streamer, clip, score };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score);
}

module.exports = {
  scoreClip,
  bestScoredByCategory,
  CATEGORIES,
  AGENTS,
  categoryForGame,
  agentById,
  publicAgents,
  publicCategories,
  captionFor,
  promoBriefFor,
};
