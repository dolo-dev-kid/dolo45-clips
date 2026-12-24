// Dolo45 Clips — actual AI for the four merged agents.
// Christy, Amber, Gunzz and Destiny personas (from their agent
// repos) live in src/agents.js. This module powers them:
//   - GROQ_API_KEY set  -> real Groq chat completions, persona system
//     prompt per agent, model from GROQ_MODEL.
//   - No key            -> honest persona fallback (template replies
//     in character) clearly labeled engine:'persona-fallback' so
//     nobody mistakes it for a live model. Add the key in Render
//     Environment and the same endpoints become real AI.
'use strict';

const { agentById } = require('./agents');

function aiStatus(cfg) {
  return {
    engine: cfg.groqApiKey ? 'groq' : 'persona-fallback',
    groqConfigured: Boolean(cfg.groqApiKey),
    model: cfg.groqApiKey ? cfg.groqModel : null,
    blocker: cfg.groqApiKey ? null
      : 'GROQ_API_KEY is not set in Render Environment — agents answer with in-character persona templates until Wesley pastes the Groq key (same key as the five agent services).',
  };
}

function systemPrompt(agent) {
  return [
    agent.persona,
    'You work the Dolo45 Clips agent desk for Wesley Robinson (Dolo45), Legendary Legacy, Pittsburgh, black-and-gold, Fly Shit Only.',
    `Your lane: ${agent.job}`,
    'Rules: only real streamers/clips from official Twitch/YouTube/Kick data — never invent a streamer, viewer count or clip. Found footage is credited and linked, never re-uploaded without permission. Original promos are our own footage. Whop/Content Rewards: submit only the best-scored clip per category to a joined campaign. Keep replies short, in character, and useful.',
  ].join(' ');
}

function fallbackReply(agent, message) {
  const m = String(message || '').toLowerCase();
  const openers = {
    destiny: 'Mi corazón, Destiny here 👑',
    christy: 'Hey sugar, Christy here 👑',
    amber: 'Amber here, queen energy 👑',
    gunzz: 'Gunzz here. Let’s work 👑',
  };
  let body;
  if (/whop|paid|money|earn/.test(m)) {
    body = 'Whop/Content Rewards pays for views on approved clips, so we only submit the best-scored clip per category to a campaign Wesley joined — never a pile of weak clips. Queue is on this page; submission needs the Whop user OAuth connected.';
  } else if (/top|streamer|live|who/.test(m)) {
    body = 'I rank the top 5 streamers in each of the top 5 games (GTA, Fortnite, Call of Duty/Warzone, Just Chatting/IRL, Minecraft) from official Twitch, YouTube and Kick data. If the board is empty, the API keys still need to go into Render — I never fake a ranking.';
  } else if (/clip|post|generate|mp4|video/.test(m)) {
    body = 'I find the best real clip, score it 0–100, post the credited link to the Dolo45 Clips feed, and generate an original Legendary Legacy MP4 promo pointing to it. I do not re-upload somebody else’s footage without permission.';
  } else {
    body = agent.job + ' Ask me about the top streamers, the best clip, or Whop.';
  }
  return `${openers[agent.id] || agent.name + ' here 👑'} ${body}`;
}

async function agentChat(cfg, agentId, message, fetchImpl) {
  const agent = agentById(agentId);
  if (!agent) return null;
  const text = String(message || '').slice(0, 1000);
  if (!cfg.groqApiKey) {
    return { agent: agent.id, name: agent.name, engine: 'persona-fallback', reply: fallbackReply(agent, text), blocker: aiStatus(cfg).blocker };
  }
  const fetchFn = fetchImpl || fetch;
  const res = await fetchFn('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.groqApiKey}` },
    body: JSON.stringify({
      model: cfg.groqModel,
      messages: [
        { role: 'system', content: systemPrompt(agent) },
        { role: 'user', content: text },
      ],
      max_tokens: 300,
      temperature: 0.7,
    }),
  });
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
  const data = await res.json();
  const reply = data && data.choices && data.choices[0] && data.choices[0].message
    ? String(data.choices[0].message.content || '').trim() : '';
  if (!reply) throw new Error('Groq returned an empty reply');
  return { agent: agent.id, name: agent.name, engine: 'groq', model: cfg.groqModel, reply };
}

// AI caption for a found clip (Groq when keyed, credited template otherwise).
async function aiCaption(cfg, agent, streamer, clip, fetchImpl) {
  const { captionFor } = require('./agents');
  const fallback = captionFor(streamer, clip);
  if (!cfg.groqApiKey) return { caption: fallback, engine: 'persona-fallback' };
  try {
    const out = await agentChat(cfg, agent.id,
      `Write ONE short post caption (max 220 chars) for this clip. Streamer: ${streamer.name} on ${streamer.platform}, game: ${streamer.game}, clip title: "${clip.title}", link: ${clip.url}. Credit the streamer, include the link, hashtags #Dolo45Clips #LegendaryLegacy. Caption only.`,
      fetchImpl);
    return { caption: out.reply.slice(0, 600), engine: 'groq' };
  } catch (err) {
    return { caption: fallback, engine: 'persona-fallback', note: `Groq caption failed (${err.message}); template used.` };
  }
}

module.exports = { aiStatus, agentChat, aiCaption, fallbackReply, systemPrompt };
