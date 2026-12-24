// Dolo45 Clips — agent desk runner (Christy / Amber / Gunzz).
//
// One run: pull live Top 25s, take the best-scored clip per
// category, queue credited link posts + an original MP4 promo brief
// for the lane agent, queue Whop jobs only for eligible best-scored
// clips, and record the run with its blockers. Dispatch to an agent
// service happens only when that agent's webhook is configured;
// otherwise jobs wait in Mongo for the agent/worker to pull.
'use strict';

const { AgentJob, AgentRun, WhopCampaign, PublishJob, Clip } = require('./models');
const { aiCaption } = require('./ai');
const { generatePromoMp4 } = require('./clipFactory');
const path = require('path');
const { getTopStreamers } = require('./topStreamers');
const { agentById, bestScoredByCategory, promoBriefFor } = require('./agents');
const { publishableChannels } = require('./publisher');
const { campaignMatches, evaluateWhopSubmission, submitWhopBounty, whopStatus } = require('./whop');

async function createJobIfNew(fields) {
  const existing = await AgentJob.findOne({
    type: fields.type,
    clipUrl: fields.clipUrl || '',
    campaignId: fields.campaignId || '',
    agent: fields.agent,
    status: { $in: ['pending', 'dispatched', 'blocked'] },
  }).lean();
  if (existing) return { job: existing, created: false };
  const job = await AgentJob.create(fields);
  return { job, created: true };
}

async function dispatchJob(cfg, job, fetchImpl) {
  const url = cfg.agentWebhooks && cfg.agentWebhooks[job.agent];
  if (!url) return { dispatched: false, note: 'Queued for agent/worker pull — no webhook configured for this agent.' };
  const fetchFn = fetchImpl || fetch;
  try {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.agentWebhookToken ? { Authorization: `Bearer ${cfg.agentWebhookToken}` } : {}),
      },
      body: JSON.stringify({
        source: 'dolo45-clips-agent-desk',
        job: {
          id: String(job._id), agent: job.agent, type: job.type, category: job.category,
          title: job.title, gamer: job.gamer, game: job.game, clipUrl: job.clipUrl,
          caption: job.caption, brief: job.brief, score: job.score,
          campaignId: job.campaignId, campaignTitle: job.campaignTitle,
        },
      }),
    });
    if (!res.ok) throw new Error(`agent webhook HTTP ${res.status}`);
    await AgentJob.findByIdAndUpdate(job._id, { status: 'dispatched', note: 'Dispatched to agent webhook.' });
    return { dispatched: true, note: 'Dispatched to agent webhook.' };
  } catch (err) {
    await AgentJob.findByIdAndUpdate(job._id, { note: `Webhook dispatch failed: ${String(err.message || err).slice(0, 200)}` });
    return { dispatched: false, note: 'Webhook dispatch failed — job stays pending.' };
  }
}

async function runAgentDesk(cfg, opts) {
  const options = opts || {};
  const data = await getTopStreamers(cfg, options.fetchImpl, { force: Boolean(options.force) });
  const best = bestScoredByCategory(data.categories);
  const blockers = [];
  for (const src of data.sources) {
    if (src.status !== 'ok') blockers.push(`${src.platform}: ${src.status} — ${src.detail}`);
  }
  if (!best.length) blockers.push('No ranked clips yet — add Twitch/YouTube/Kick API keys so the agents can find real live clips.');

  let jobsCreated = 0;
  let publishJobsCreated = 0;
  let whopJobsCreated = 0;
  let feedPosted = 0;
  let promosGenerated = 0;
  const createdJobs = [];

  for (const item of best) {
    const agent = agentById(item.category.agent) || { id: item.category.agent, name: item.category.agentName };
    const base = {
      agent: agent.id,
      category: item.category.id,
      title: item.clip.title || '',
      gamer: item.streamer.name,
      game: item.streamer.game,
      clipUrl: item.clip.url,
      score: item.score,
      caption: item.clip.caption || '',
      rightsStatus: item.streamer.rightsStatus,
    };
    // AI caption (Groq when keyed, credited template otherwise).
    const cap = await aiCaption(cfg, agent, item.streamer, item.clip, options.fetchImpl);
    base.caption = cap.caption;
    // 0) Post the credited best clip ON the Dolo45 Clips app feed now.
    const feedExisting = await Clip.findOne({ clipUrl: item.clip.url }).lean();
    if (!feedExisting) {
      await Clip.create({
        title: (item.clip.title || 'Best clip').slice(0, 120),
        gamer: item.streamer.name.slice(0, 80),
        game: (item.streamer.game || item.category.name).slice(0, 80),
        clipUrl: item.clip.url,
        submittedBy: `${agent.name} (agent desk, score ${item.score})`.slice(0, 80),
      });
      feedPosted += 1;
    }
    // 1) Credited link post job for the lane agent.
    const post = await createJobIfNew({ ...base, type: 'post-link', brief: `Post the credited original clip link with the caption. Do not re-upload the footage without permission.` });
    if (post.created) { jobsCreated += 1; createdJobs.push(post.job); }
    // 2) Original MP4 promo brief (own footage, generated by worker).
    const promo = await createJobIfNew({ ...base, type: 'generate-promo', brief: promoBriefFor(agent, item.category, item.streamer) });
    if (promo.created) { jobsCreated += 1; createdJobs.push(promo.job); }
    // 2b) Generate the ORIGINAL MP4 promo in-process when ffmpeg is
    // on the host; otherwise the job stays pending for a worker.
    if (promo.job.status === 'pending') {
      const gen = await generatePromoMp4({ cfg, agent, streamer: item.streamer, clip: item.clip, category: item.category, score: item.score });
      if (gen.ok) {
        const rel = '/videos/generated/' + path.basename(gen.file);
        await AgentJob.findByIdAndUpdate(promo.job._id, {
          status: 'done', resultUrl: rel, completedAt: new Date(),
          note: `Original MP4 promo generated in-app (${gen.bytes} bytes). Render disk is ephemeral — worker should archive it.`,
        });
        promosGenerated += 1;
      } else if (!blockers.includes(gen.blocker)) {
        blockers.push(gen.blocker);
      }
    }
    // 3) Social publish queue: best clip per category only.
    for (const channel of publishableChannels()) {
      const existing = await PublishJob.findOne({ clipUrl: item.clip.url, channel: channel.id, status: 'pending' }).lean();
      if (existing) continue;
      await PublishJob.create({
        title: (item.clip.title || 'Best clip').slice(0, 120),
        gamer: item.streamer.name.slice(0, 80),
        game: (item.streamer.game || item.category.name).slice(0, 80),
        clipUrl: item.clip.url,
        channel: channel.id,
        agent: agent.id,
        category: item.category.id,
        score: item.score,
        caption: item.clip.caption || '',
        rightsStatus: item.streamer.rightsStatus,
        status: 'pending',
        note: `Best-scored ${item.category.name} clip (score ${item.score}) found by ${agent.name}. Credited link post.`,
      });
      publishJobsCreated += 1;
    }
  }

  // 3b) Destiny final call: overall best clip gets her sign-off job.
  if (best.length) {
    const top = best[0];
    const call = await createJobIfNew({
      agent: 'destiny', type: 'post-link', category: top.category.id,
      title: top.clip.title || '', gamer: top.streamer.name, game: top.streamer.game,
      clipUrl: top.clip.url, score: top.score, caption: top.clip.caption || '',
      rightsStatus: top.streamer.rightsStatus,
      brief: `Destiny final call: overall best-scored clip this run (score ${top.score}, ${top.category.name}). Approve posting + Whop submission, or reject with reason.`,
    });
    if (call.created) { jobsCreated += 1; createdJobs.push(call.job); }
  }

  // 4) Whop: best-scored only, eligible campaigns only.
  const campaigns = await WhopCampaign.find({ active: true }).lean();
  if (!campaigns.length) blockers.push('No Whop/Content Rewards campaigns registered — add a joined campaign in admin before any Whop submission.');
  const ws = whopStatus(cfg);
  if (ws.blocker) blockers.push(ws.blocker);
  for (const item of best) {
    for (const campaign of campaigns) {
      if (!campaignMatches(campaign, item)) continue;
      const postedUrl = options.postedUrls && options.postedUrls[item.clip.url] ? options.postedUrls[item.clip.url] : '';
      const verdict = evaluateWhopSubmission(cfg, campaign, item, postedUrl);
      const agent = agentById(item.category.agent) || { id: item.category.agent };
      const fields = {
        agent: agent.id,
        type: 'whop-submit',
        category: item.category.id,
        title: item.clip.title || '',
        gamer: item.streamer.name,
        game: item.streamer.game,
        clipUrl: item.clip.url,
        postedUrl,
        campaignId: campaign.campaignId || String(campaign._id),
        campaignTitle: campaign.title,
        score: item.score,
        caption: item.clip.caption || '',
        brief: `Submit only this best-scored clip (score ${item.score}) to "${campaign.title}" via ${verdict.route}. Rules: ${campaign.rules || 'read the campaign brief first.'}`,
        rightsStatus: campaign.rightsConfirmed ? 'campaign-rights-confirmed' : 'link-only-needs-permission-to-reupload',
        status: verdict.eligible ? 'pending' : 'blocked',
        note: verdict.eligible ? `Eligible via ${verdict.route}.` : verdict.blockers.join(' '),
      };
      const { job, created } = await createJobIfNew(fields);
      if (created) { whopJobsCreated += 1; jobsCreated += 1; createdJobs.push(job); }
      // Eligible Whop bounty + user OAuth = submit for real, now.
      if (verdict.eligible && verdict.route === 'whop-api' && options.submitWhop !== false) {
        try {
          const result = await submitWhopBounty(cfg, campaign, item, postedUrl, options.fetchImpl);
          await AgentJob.findByIdAndUpdate(job._id, {
            status: 'done', resultUrl: postedUrl, completedAt: new Date(),
            note: `Submitted to Whop (${result.id || 'no id returned'}, ${result.state}).`,
          });
        } catch (err) {
          await AgentJob.findByIdAndUpdate(job._id, { status: 'failed', note: String(err.message || err).slice(0, 500) });
        }
      }
    }
  }

  for (const job of createdJobs) {
    if (job.status === 'pending') await dispatchJob(cfg, job, options.fetchImpl);
  }

  const categoryCounts = {};
  for (const cat of data.categories) categoryCounts[cat.id] = cat.count;
  const run = await AgentRun.create({
    trigger: options.trigger || 'manual',
    sources: data.sources,
    categoryCounts,
    jobsCreated,
    publishJobsCreated,
    whopJobsCreated,
    blockers,
  });

  return {
    runId: String(run._id),
    updatedAt: data.updatedAt,
    categories: data.categories.map((c) => ({ id: c.id, name: c.name, agent: c.agent, count: c.count })),
    best: best.map((b) => ({
      category: b.category.id, agent: b.category.agent, streamer: b.streamer.name,
      platform: b.streamer.platform, viewers: b.streamer.viewers,
      clipTitle: b.clip.title, clipUrl: b.clip.url, score: b.score,
    })),
    jobsCreated,
    publishJobsCreated,
    whopJobsCreated,
    feedPosted,
    promosGenerated,
    blockers,
  };
}

module.exports = { runAgentDesk, dispatchJob, createJobIfNew };
