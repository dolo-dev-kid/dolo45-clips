// Dolo45 Clips — real earnings analytics. No demo numbers: every
// figure comes from recorded AgentJob/PublishJob/Clip rows. Views and
// revenue are recorded when a posted clip's real stats come back
// (admin update or Whop/platform sync); until then they are 0 and
// labeled as such. Goal: first $500.
'use strict';

const GOAL_USD = 500;

function platformOf(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('twitch')) return 'twitch';
  if (u.includes('youtube') || u.includes('youtu.be')) return 'youtube';
  if (u.includes('kick')) return 'kick';
  if (u.includes('tiktok')) return 'tiktok';
  if (u.includes('instagram')) return 'instagram';
  if (u.includes('facebook')) return 'facebook';
  if (u.includes('whop')) return 'whop';
  return 'other';
}

function bucket(rows, keyFn) {
  const out = {};
  for (const r of rows) {
    const k = keyFn(r) || 'unknown';
    if (!out[k]) out[k] = { clips: 0, views: 0, revenueUsd: 0, submitted: 0, posted: 0 };
    out[k].clips += 1;
    out[k].views += Number(r.views) || 0;
    out[k].revenueUsd = Math.round((out[k].revenueUsd + (Number(r.revenueUsd) || 0)) * 100) / 100;
    if (r.type === 'whop-submit' && r.status === 'done') out[k].submitted += 1;
    if (r.postedUrl || r.status === 'done') out[k].posted += 1;
  }
  return out;
}

function summarize(jobs, clips) {
  const whopJobs = jobs.filter((j) => j.type === 'whop-submit');
  const totalRevenue = Math.round(jobs.reduce((s, j) => s + (Number(j.revenueUsd) || 0), 0) * 100) / 100;
  const totalViews = jobs.reduce((s, j) => s + (Number(j.views) || 0), 0);
  return {
    goalUsd: GOAL_USD,
    revenueUsd: totalRevenue,
    remainingUsd: Math.max(0, Math.round((GOAL_USD - totalRevenue) * 100) / 100),
    progressPct: Math.min(100, Math.round((totalRevenue / GOAL_USD) * 1000) / 10),
    totalViews,
    feedClips: clips.length,
    jobs: jobs.length,
    whop: {
      queued: whopJobs.filter((j) => j.status === 'pending').length,
      blocked: whopJobs.filter((j) => j.status === 'blocked').length,
      submitted: whopJobs.filter((j) => j.status === 'done').length,
      views: whopJobs.reduce((s, j) => s + (Number(j.views) || 0), 0),
      revenueUsd: Math.round(whopJobs.reduce((s, j) => s + (Number(j.revenueUsd) || 0), 0) * 100) / 100,
    },
    perAgent: bucket(jobs, (j) => j.agent),
    perPlatform: bucket(jobs, (j) => platformOf(j.postedUrl || j.clipUrl)),
    perCategory: bucket(jobs, (j) => j.category),
    perClip: jobs
      .filter((j) => j.clipUrl)
      .map((j) => ({
        id: String(j._id), agent: j.agent, type: j.type, category: j.category,
        title: j.title, gamer: j.gamer, score: j.score, status: j.status,
        platform: platformOf(j.postedUrl || j.clipUrl),
        clipUrl: j.clipUrl, postedUrl: j.postedUrl || '',
        views: Number(j.views) || 0, revenueUsd: Number(j.revenueUsd) || 0,
        campaignTitle: j.campaignTitle || '',
      }))
      .sort((a, b) => b.revenueUsd - a.revenueUsd || b.views - a.views || b.score - a.score)
      .slice(0, 100),
    honesty: 'Real recorded numbers only. Views/revenue stay 0 until a posted clip\'s actual stats are recorded (admin update or Whop/platform sync). No demo metrics.',
  };
}

module.exports = { GOAL_USD, platformOf, summarize };
