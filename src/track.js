// Dolo45 Clips — proprietary referral analytics (Legendary Legacy
// pattern, mirrors dolo45-merch). Added 25 Dec 2026, analytics rollout.
// POST /api/track {type:'visit'|'click'|'signup'|'booking'|'order', ref,
// item, visitor} — ref sanitize: uppercase [A-Z0-9_-], max 24, default
// DOLO45. Events land in the Mongo 'trackEvents' collection (in-memory
// fallback when the DB is down). Referral totals are merged into the
// existing admin earnings analytics (GET /api/admin/analytics).
'use strict';

const mongoose = require('mongoose');
const crypto = require('crypto');
const { isConnected } = require('./db');

const DEFAULT_REF = 'DOLO45';
const TRACK_TYPES = ['visit', 'click', 'signup', 'booking', 'order'];

function cleanTrackRef(v) {
  const r = String(v || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  return r || DEFAULT_REF;
}

const trackEventSchema = new mongoose.Schema({
  type: { type: String, required: true, index: true },
  ref: { type: String, required: true, index: true },
  item: { type: String, default: '' },
  visitorId: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now, index: true },
});
const TrackEvent = mongoose.models.TrackEvent || mongoose.model('TrackEvent', trackEventSchema, 'trackEvents');

const mem = [];

async function recordTrack(type, ref, item, visitor) {
  const e = {
    type: TRACK_TYPES.includes(type) ? type : 'visit',
    ref: cleanTrackRef(ref),
    item: String(item || '').slice(0, 120),
    visitorId: visitor ? crypto.createHash('sha256').update(String(visitor)).digest('hex').slice(0, 24) : '',
    createdAt: new Date(),
  };
  if (isConnected()) {
    try { await TrackEvent.create(e); return e; } catch (err) { /* fall through to memory */ }
  }
  mem.push(e);
  if (mem.length > 20000) mem.splice(0, mem.length - 20000);
  return e;
}

async function listTrack() {
  if (isConnected()) {
    try { return await TrackEvent.find({}).sort({ createdAt: -1 }).limit(5000).lean(); } catch (e) { /* fall through */ }
  }
  return [...mem].reverse();
}

async function referralSummary(req) {
  const ev = await listTrack();
  const rows = {};
  const row = (r) => rows[r] || (rows[r] = { ref: r, visits: 0, visitors: new Set(), clicks: 0, signups: 0, bookings: 0, orders: 0 });
  let visits = 0, clicks = 0;
  const visitors = new Set();
  const clickItems = {};
  for (const e of ev) {
    const r = row(cleanTrackRef(e.ref));
    if (e.type === 'visit') { visits++; r.visits++; if (e.visitorId) { visitors.add(e.ref + ':' + e.visitorId); r.visitors.add(e.visitorId); } }
    else if (e.type === 'click') { clicks++; r.clicks++; if (e.item) clickItems[e.item] = (clickItems[e.item] || 0) + 1; }
    else if (e.type === 'signup') r.signups++;
    else if (e.type === 'booking') r.bookings++;
    else if (e.type === 'order') r.orders++;
  }
  const base = req ? `${req.protocol}://${req.get('host')}` : 'https://dolo45-clips.onrender.com';
  return {
    trackedLink: base + '/?ref=' + DEFAULT_REF,
    storage: isConnected() ? 'mongo' : 'memory',
    totals: { visits, uniqueVisitors: visitors.size, clicks },
    byRef: Object.values(rows).map((r) => ({ ref: r.ref, visits: r.visits, visitors: r.visitors.size, clicks: r.clicks, signups: r.signups, bookings: r.bookings, orders: r.orders }))
      .sort((a, z) => z.visits - a.visits || z.clicks - a.clicks),
    byClickItem: Object.entries(clickItems).map(([item, count]) => ({ item, count })).sort((a, z) => z.count - a.count),
  };
}

module.exports = { DEFAULT_REF, cleanTrackRef, recordTrack, referralSummary, TrackEvent };
