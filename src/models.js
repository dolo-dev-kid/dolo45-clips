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

module.exports = { Clip, PublishJob, Profile };
