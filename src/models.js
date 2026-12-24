// Dolo45 Clips — Mongoose models.
//
// Clip: a link to a gaming clip — title, the gamer/streamer in it,
// the game, the clip URL (YouTube / TikTok / Twitch only), and who
// submitted it. Clips are LINKS only: files are NOT uploaded to this
// server — Render's disk is ephemeral — so a clip always links out
// to where the video already lives.
const mongoose = require('mongoose');

const clipSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  gamer: { type: String, required: true, trim: true, maxlength: 80 },
  game: { type: String, required: true, trim: true, maxlength: 80 },
  clipUrl: { type: String, required: true, trim: true, maxlength: 1000 },
  submittedBy: { type: String, trim: true, maxlength: 80, default: 'Anonymous' },
  createdAt: { type: Date, default: Date.now },
});

clipSchema.index({ createdAt: -1 });
clipSchema.index({ gamer: 1, createdAt: -1 });
clipSchema.index({ game: 1, createdAt: -1 });

const Clip = mongoose.models.Clip || mongoose.model('Clip', clipSchema, 'clips');

// PublishJob: one clip queued for one of Wesley's channels.
// status: pending (waiting to go out) | posted (confirmed out) |
// failed (attempted, did not go out — see note) | skipped (channel
// cannot publish this clip). The queue is the record: nothing is
// ever marked posted that did not actually go out.
const publishJobSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  gamer: { type: String, required: true, trim: true, maxlength: 80 },
  game: { type: String, required: true, trim: true, maxlength: 80 },
  clipUrl: { type: String, required: true, trim: true, maxlength: 1000 },
  channel: { type: String, required: true, trim: true, maxlength: 40 },
  agent: { type: String, trim: true, maxlength: 40, default: '' },
  category: { type: String, trim: true, maxlength: 60, default: '' },
  score: { type: Number, default: 0 },
  caption: { type: String, trim: true, maxlength: 600, default: '' },
  rightsStatus: { type: String, trim: true, maxlength: 80, default: 'link-only-needs-permission-to-reupload' },
  status: { type: String, enum: ['pending', 'posted', 'failed', 'skipped'], default: 'pending' },
  note: { type: String, trim: true, maxlength: 300, default: '' },
  postedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
});

publishJobSchema.index({ status: 1, createdAt: 1 });
publishJobSchema.index({ clipUrl: 1, channel: 1, status: 1 });

const PublishJob = mongoose.models.PublishJob || mongoose.model('PublishJob', publishJobSchema, 'publish_jobs');

// Profile: a clipper's own customizable page. Each profile has a
// display name, a profile picture (image link), a theme song (a song
// link the clipper picks), and a short bio — plus a personal PIN the
// clipper sets when creating the profile. Edits need that PIN; there
// is no signup/login system, and the admin PIN is never involved.
// The PIN is stored as a scrypt hash with a per-profile salt —
// never in plain text, never logged. Pictures and songs are LINKS
// only, same as clips: no file uploads, Render's disk is ephemeral.
const profileSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 40 },
  nameKey: { type: String, required: true, trim: true, lowercase: true, maxlength: 40, unique: true },
  bio: { type: String, trim: true, maxlength: 200, default: '' },
  avatarUrl: { type: String, trim: true, maxlength: 1000, default: '' },
  themeSongUrl: { type: String, trim: true, maxlength: 1000, default: '' },
  themeSongTitle: { type: String, trim: true, maxlength: 120, default: '' },
  pinSalt: { type: String, required: true },
  pinHash: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});

profileSchema.index({ createdAt: -1 });

const Profile = mongoose.models.Profile || mongoose.model('Profile', profileSchema, 'profiles');

// AgentJob: one assignment for Christy, Amber or Gunzz.
// type: post-link (credited found clip), generate-promo (original
// MP4 brief), whop-submit (best-scored clip to a joined campaign).
// A job is only done when a worker/agent reports the real result
// URL — pending means it has not happened yet.
const agentJobSchema = new mongoose.Schema({
  agent: { type: String, required: true, trim: true, maxlength: 40 },
  type: { type: String, enum: ['post-link', 'generate-promo', 'whop-submit'], required: true },
  category: { type: String, trim: true, maxlength: 60, default: '' },
  title: { type: String, trim: true, maxlength: 200, default: '' },
  gamer: { type: String, trim: true, maxlength: 80, default: '' },
  game: { type: String, trim: true, maxlength: 80, default: '' },
  clipUrl: { type: String, trim: true, maxlength: 1000, default: '' },
  postedUrl: { type: String, trim: true, maxlength: 1000, default: '' },
  campaignId: { type: String, trim: true, maxlength: 120, default: '' },
  campaignTitle: { type: String, trim: true, maxlength: 200, default: '' },
  score: { type: Number, default: 0 },
  caption: { type: String, trim: true, maxlength: 600, default: '' },
  brief: { type: String, trim: true, maxlength: 2000, default: '' },
  rightsStatus: { type: String, trim: true, maxlength: 80, default: 'link-only-needs-permission-to-reupload' },
  status: { type: String, enum: ['pending', 'dispatched', 'done', 'failed', 'blocked'], default: 'pending' },
  note: { type: String, trim: true, maxlength: 500, default: '' },
  resultUrl: { type: String, trim: true, maxlength: 1000, default: '' },
  views: { type: Number, default: 0, min: 0 },
  revenueUsd: { type: Number, default: 0, min: 0 },
  createdAt: { type: Date, default: Date.now },
  completedAt: { type: Date, default: null },
});
agentJobSchema.index({ status: 1, createdAt: 1 });
agentJobSchema.index({ agent: 1, status: 1, createdAt: -1 });
agentJobSchema.index({ type: 1, clipUrl: 1, campaignId: 1, status: 1 });
const AgentJob = mongoose.models.AgentJob || mongoose.model('AgentJob', agentJobSchema, 'agent_jobs');

// WhopCampaign: a Content Rewards / Whop campaign Wesley has joined.
// campaignId is a Whop bnty_ id when it is a Whop bounty; a
// contentrewards.com campaign keeps its URL and submits through the
// worker/manual path. rightsConfirmed means the campaign source /
// permission is confirmed for clipping — without it, no submission.
const whopCampaignSchema = new mongoose.Schema({
  campaignId: { type: String, trim: true, maxlength: 120, default: '' },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  url: { type: String, trim: true, maxlength: 1000, default: '' },
  category: { type: String, trim: true, maxlength: 60, default: '' },
  keywords: { type: String, trim: true, maxlength: 300, default: '' },
  rules: { type: String, trim: true, maxlength: 2000, default: '' },
  minScore: { type: Number, default: 70 },
  joined: { type: Boolean, default: false },
  rightsConfirmed: { type: Boolean, default: false },
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
});
whopCampaignSchema.index({ active: 1, category: 1 });
const WhopCampaign = mongoose.models.WhopCampaign || mongoose.model('WhopCampaign', whopCampaignSchema, 'whop_campaigns');

// AgentRun: one finder pass, with honest counts and blockers.
const agentRunSchema = new mongoose.Schema({
  trigger: { type: String, trim: true, maxlength: 40, default: 'manual' },
  sources: { type: [mongoose.Schema.Types.Mixed], default: [] },
  categoryCounts: { type: mongoose.Schema.Types.Mixed, default: {} },
  jobsCreated: { type: Number, default: 0 },
  publishJobsCreated: { type: Number, default: 0 },
  whopJobsCreated: { type: Number, default: 0 },
  blockers: { type: [String], default: [] },
  createdAt: { type: Date, default: Date.now },
});
const AgentRun = mongoose.models.AgentRun || mongoose.model('AgentRun', agentRunSchema, 'agent_runs');

// Setting: small key/value store. adminPin row holds Wesley's
// scrypt-hashed admin PIN (never plain text), mustChangePin while
// the starter PIN is in place, and sessionVersion (rotated on PIN
// change so older indefinite tokens stop working).
const settingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
  pinSalt: { type: String, default: '' },
  pinHash: { type: String, default: '' },
  mustChangePin: { type: Boolean, default: true },
  sessionVersion: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});
const Setting = mongoose.models.Setting || mongoose.model('Setting', settingSchema, 'settings');

module.exports = { Clip, PublishJob, Profile, AgentJob, WhopCampaign, AgentRun, Setting };
