// Dolo45 Clips — local tests against REAL in-memory Mongo
// (mongodb-memory-server). No mockups, no test data left in the repo.
// Run: npm test
//
// Admin PIN flow: starter PIN forces a change; tests then save a
// TEST-ONLY PIN (13579). Wesley's real PIN is hashed in Mongo only,
// never in any committed file.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MongoMemoryServer } = require('mongodb-memory-server');

// Env BEFORE any src/ requires: src/config.js captures these values
// at require time.
process.env.JWT_SECRET = 'test-only-jwt-secret';
process.env.PORT = '0';
process.env.AGENT_RUN_MINUTES = '0';

// mongodb-memory-server defaults its data dir to /tmp (a 512 MB tmpfs
// that fills fast and strands orphan mongods). Pin it to the home
// filesystem and wipe it first so every run starts from a clean DB.
const TEST_MONGO_DIR = path.join(process.env.HOME || '/home/hatch', 'workspace', '.dolo45-clips-test-tmp', 'mongo-data');
fs.rmSync(TEST_MONGO_DIR, { recursive: true, force: true });
fs.mkdirSync(TEST_MONGO_DIR, { recursive: true });

let mongod;
let base;
let server;
let adminToken;

async function waitForHealth(timeoutMs = 30000) {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) {
        const body = await res.json();
        if (body.db === 'connected') return body;
      }
    } catch (e) { /* not up yet */ }
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for connected health');
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function login(pin) {
  return fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
}

function authHeaders() {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` };
}

async function postClip(body, headers) {
  return fetch(`${base}/api/clips`, {
    method: 'POST',
    headers: headers || { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const GOOD_CLIP = {
  title: 'Speed loses it after a 1v5 clutch',
  gamer: 'IShowSpeed',
  game: 'Fortnite',
  clipUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  submittedBy: 'Dolo45',
};

test.before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { dbPath: TEST_MONGO_DIR } });
  process.env.MONGODB_URI = mongod.getUri();
  // server.js reads config at require time; env must be set first.
  delete require.cache[require.resolve('../src/config.js')];
  const srv = require('../server.js');
  server = srv.server;
  const port = server.address().port;
  base = `http://127.0.0.1:${port}`;
  await waitForHealth();
});

test.after(async () => {
  if (server) await new Promise((r) => server.close(r));
  const mongoose = require('mongoose');
  await mongoose.disconnect().catch(() => {});
  if (mongod) await mongod.stop();
});

test('health ok; page serves with Top Gamers + How Clipping Pays + scam warning + admin link; /admin serves the admin page', async () => {
  const health = await (await fetch(`${base}/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.app, 'dolo45-clips');
  assert.equal(health.db, 'connected');

  const page = await (await fetch(`${base}/`)).text();
  assert.match(page, /id="top-gamers"/);
  assert.match(page, /Top Gamers to Clip/);
  assert.match(page, /IShowSpeed/);
  assert.match(page, /Kai Cenat/);
  assert.match(page, /xQc/);
  assert.match(page, /N3on/);
  assert.match(page, /GTA VI is the game of the moment/);
  assert.match(page, /id="how-clipping-pays"/);
  assert.match(page, /How Clipping Pays/);
  assert.match(page, /Whop \/ Content Rewards/);
  assert.match(page, /TikTok Creator Rewards/);
  assert.match(page, /YouTube Shorts/);
  assert.match(page, /Never pay to join a clip program/);
  assert.match(page, /Guaranteed viral/);
  assert.match(page, /id="agent-desk"/);
  assert.match(page, /Agent Clip Desk/);
  assert.match(page, /\/videos\/christy\.mp4/);
  assert.match(page, /\/videos\/amber\.mp4/);
  assert.match(page, /\/videos\/gunzz\.mp4/);
  assert.match(page, /id="top25"/);
  assert.match(page, /Top 25 Live/);
  assert.match(page, /id="top-streamers"/);
  assert.match(page, /Top 3 Streamers Right Now/);
  assert.match(page, /id="profiles"/);
  assert.match(page, /Clipper Profiles/);
  assert.match(page, /Make your page/);
  assert.match(page, /id="publish-channels"/);
  assert.match(page, /Auto-Publish/);
  assert.match(page, /href="\/admin"/);
  assert.match(page, /Clips admin/);

  const adminPage = await fetch(`${base}/admin`);
  assert.equal(adminPage.status, 200);
  const adminHtml = await adminPage.text();
  assert.match(adminHtml, /Clips Admin/);
  assert.match(adminHtml, /id="login-form"/);
});

test('admin PIN: starter forces change, APIs locked 403, saved PIN hashed, sessions rotate', async () => {
  const wrong = await login('9999');
  assert.equal(wrong.status, 401);
  assert.match((await wrong.json()).error, /Wrong PIN/);
  assert.equal((await login('')).status, 401);

  // Starter PIN signs in but must change.
  const starter = await login('0000');
  assert.equal(starter.status, 200);
  const starterBody = await starter.json();
  assert.equal(starterBody.mustChangePin, true);
  const starterHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${starterBody.token}` };

  // Every other admin API is locked until the PIN is changed.
  const locked = await fetch(`${base}/api/admin/clips`, { headers: starterHeaders });
  assert.equal(locked.status, 403);
  assert.equal((await locked.json()).code, 'PIN_CHANGE_REQUIRED');
  const lockedAnalytics = await fetch(`${base}/api/admin/analytics`, { headers: starterHeaders });
  assert.equal(lockedAnalytics.status, 403);

  // Session endpoint reports the forced change.
  const sess = await (await fetch(`${base}/api/admin/session`, { headers: starterHeaders })).json();
  assert.equal(sess.mustChangePin, true);

  // Starter itself / bad formats are refused as the new PIN.
  for (const bad of ['0000', '123', 'abcd', '1234567890123']) {
    const r = await fetch(`${base}/api/admin/change-pin`, {
      method: 'POST', headers: starterHeaders, body: JSON.stringify({ newPin: bad }),
    });
    assert.equal(r.status, 400, `bad new PIN rejected: ${bad}`);
  }

  // Save Wesley's own (test-only) PIN.
  const changed = await fetch(`${base}/api/admin/change-pin`, {
    method: 'POST', headers: starterHeaders, body: JSON.stringify({ newPin: '13579' }),
  });
  assert.equal(changed.status, 200);
  const changedBody = await changed.json();
  assert.equal(changedBody.mustChangePin, false);
  adminToken = changedBody.token;

  // Starter token rotated out; starter PIN no longer signs in.
  assert.equal((await fetch(`${base}/api/admin/clips`, { headers: starterHeaders })).status, 401);
  assert.equal((await login('0000')).status, 401);

  // Saved PIN signs in, no forced change, indefinite token (no exp).
  const good = await login('13579');
  assert.equal(good.status, 200);
  const goodBody = await good.json();
  assert.equal(goodBody.mustChangePin, false);
  const payload = JSON.parse(Buffer.from(goodBody.token.split('.')[1], 'base64url').toString());
  assert.equal(payload.exp, undefined);

  // PIN is hashed in Mongo, never plain text.
  const { Setting } = require('../src/models');
  const setting = await Setting.findOne({ key: 'adminPin' }).lean();
  assert.ok(setting.pinHash && setting.pinHash !== '13579' && !setting.pinHash.includes('13579'));
  assert.equal(setting.mustChangePin, false);

  // Voluntary change needs current PIN and rotates again.
  const badCurrent = await fetch(`${base}/api/admin/change-pin`, {
    method: 'POST', headers: authHeaders(), body: JSON.stringify({ currentPin: '0000', newPin: '24680' }),
  });
  assert.equal(badCurrent.status, 401);
  const voluntary = await fetch(`${base}/api/admin/change-pin`, {
    method: 'POST', headers: authHeaders(), body: JSON.stringify({ currentPin: '13579', newPin: '24680' }),
  });
  assert.equal(voluntary.status, 200);
  const oldToken = adminToken;
  adminToken = (await voluntary.json()).token;
  assert.equal((await fetch(`${base}/api/admin/clips`, {
    headers: { Authorization: `Bearer ${oldToken}` },
  })).status, 401);
  assert.equal((await login('13579')).status, 401);
  assert.equal((await login('24680')).status, 200);

  // No token / garbage token -> 401.
  assert.equal((await fetch(`${base}/api/admin/clips`)).status, 401);
  assert.equal((await fetch(`${base}/api/admin/clips`, {
    headers: { Authorization: 'Bearer not-a-token' },
  })).status, 401);
});

test('tutorial: onboarding on homepage + tutorial file served', async () => {
  const page = await (await fetch(`${base}/`)).text();
  assert.match(page, /id="tutorial"/);
  assert.match(page, /How To Use This App/);
  assert.match(page, /tutorial-open/);
  const tut = await fetch(`${base}/tutorial.md`);
  assert.equal(tut.status, 200);
  assert.match(await tut.text(), /Go live from the app/);
});

test('clips: submit validation (missing fields 400, bad URL host 400), good clip 201, list + gamer/game filters', async () => {
  // Public list starts empty — nothing is seeded.
  const empty = await (await fetch(`${base}/api/clips`)).json();
  assert.deepEqual(empty, []);

  // Missing fields -> 400.
  const badCases = [
    [{ gamer: 'Kai Cenat', game: 'Fortnite', clipUrl: 'https://www.youtube.com/watch?v=x' }, 'missing title'],
    [{ title: 't', game: 'Fortnite', clipUrl: 'https://www.youtube.com/watch?v=x' }, 'missing gamer'],
    [{ title: 't', gamer: 'Kai Cenat', clipUrl: 'https://www.youtube.com/watch?v=x' }, 'missing game'],
    [{ title: 't', gamer: 'Kai Cenat', game: 'Fortnite' }, 'missing clipUrl'],
    [{ title: '', gamer: 'Kai Cenat', game: 'Fortnite', clipUrl: 'https://www.youtube.com/watch?v=x' }, 'empty title'],
  ];
  for (const [payload, why] of badCases) {
    const r = await postClip(payload);
    assert.equal(r.status, 400, why);
  }

  // Bad URL hosts -> 400 (only YouTube / TikTok / Twitch allowed).
  const badUrls = [
    'https://example.com/clip.mp4',
    'https://www.instagram.com/reel/abc123/',
    'https://kick.com/clip/abc',
    'ftp://www.youtube.com/watch?v=x',
    'not-a-url',
    'https://youtube.com.evil.com/watch?v=x',
  ];
  for (const clipUrl of badUrls) {
    const r = await postClip({ ...GOOD_CLIP, clipUrl });
    assert.equal(r.status, 400, `bad host rejected: ${clipUrl}`);
  }

  // Allowed hosts -> 201: youtube, youtu.be, tiktok, twitch, clips.twitch.tv.
  const goodUrls = [
    'https://www.youtube.com/watch?v=abc123',
    'https://youtu.be/abc123',
    'https://www.tiktok.com/@someone/video/123456',
    'https://www.twitch.tv/videos/123456',
    'https://clips.twitch.tv/SomeClip-abc123',
  ];
  const savedIds = [];
  for (const clipUrl of goodUrls) {
    const r = await postClip({ ...GOOD_CLIP, clipUrl });
    assert.equal(r.status, 201, `allowed host accepted: ${clipUrl}`);
    const saved = await r.json();
    assert.equal(saved.title, GOOD_CLIP.title);
    assert.equal(saved.gamer, GOOD_CLIP.gamer);
    assert.equal(saved.game, GOOD_CLIP.game);
    assert.equal(saved.clipUrl, clipUrl);
    assert.equal(saved.submittedBy, 'Dolo45');
    assert.ok(saved.id);
    savedIds.push(saved.id);
  }

  // A clip with no submittedBy defaults to Anonymous.
  const anon = await postClip({
    title: 'Kai Cenat subathon hype moment',
    gamer: 'Kai Cenat',
    game: 'Just Chatting',
    clipUrl: 'https://clips.twitch.tv/KaiClip-xyz',
  });
  assert.equal(anon.status, 201);
  const anonBody = await anon.json();
  assert.equal(anonBody.submittedBy, 'Anonymous');
  savedIds.push(anonBody.id);

  // List shows all 6, newest first.
  const list = await (await fetch(`${base}/api/clips`)).json();
  assert.equal(list.length, 6);
  assert.equal(list[0].title, 'Kai Cenat subathon hype moment');

  // Filter by gamer (case-insensitive).
  const byGamer = await (await fetch(`${base}/api/clips?gamer=kai%20cenat`)).json();
  assert.equal(byGamer.length, 1);
  assert.equal(byGamer[0].gamer, 'Kai Cenat');

  // Filter by game.
  const byGame = await (await fetch(`${base}/api/clips?game=Just%20Chatting`)).json();
  assert.equal(byGame.length, 1);
  assert.equal(byGame[0].game, 'Just Chatting');

  const byGameFortnite = await (await fetch(`${base}/api/clips?game=Fortnite`)).json();
  assert.equal(byGameFortnite.length, 5);

  // Both filters together.
  const both = await (await fetch(`${base}/api/clips?gamer=IShowSpeed&game=Fortnite`)).json();
  assert.equal(both.length, 5);

  // A filter that matches nothing returns an empty list, not an error.
  const none = await (await fetch(`${base}/api/clips?gamer=NobodyHere`)).json();
  assert.deepEqual(none, []);

  // Stash ids for the admin delete test.
  global.__clipIds = savedIds;
});

test('admin: list and delete gating; delete removes the clip from the public feed', async () => {
  const ids = global.__clipIds;
  assert.ok(Array.isArray(ids) && ids.length === 6, 'clips from the previous test exist');

  const adminList = await (await fetch(`${base}/api/admin/clips`, { headers: authHeaders() })).json();
  assert.equal(adminList.length, 6);

  const target = ids[0];

  // Delete without a token -> 401.
  const noTokenDel = await fetch(`${base}/api/admin/clips/${target}`, { method: 'DELETE' });
  assert.equal(noTokenDel.status, 401);

  // Delete with a token -> 200.
  const del = await fetch(`${base}/api/admin/clips/${target}`, {
    method: 'DELETE', headers: authHeaders(),
  });
  assert.equal(del.status, 200);

  // Delete again -> 404.
  const delAgain = await fetch(`${base}/api/admin/clips/${target}`, {
    method: 'DELETE', headers: authHeaders(),
  });
  assert.equal(delAgain.status, 404);

  // Public feed lost exactly that clip.
  const after = await (await fetch(`${base}/api/clips`)).json();
  assert.equal(after.length, 5);
  assert.ok(!after.some((c) => c.id === target));

  // Admin list agrees.
  const adminAfter = await (await fetch(`${base}/api/admin/clips`, { headers: authHeaders() })).json();
  assert.equal(adminAfter.length, 5);
});

test('top-streamers: with no API keys configured the endpoint is honest — empty top, every source not-configured', async () => {
  const body = await (await fetch(`${base}/api/top-streamers`)).json();
  assert.deepEqual(body.top, []);
  assert.ok(body.updatedAt, 'updatedAt is set even with no sources');
  assert.equal(body.sources.length, 3);
  for (const src of body.sources) {
    assert.equal(src.status, 'not-configured');
    assert.equal(src.streams, 0);
  }
  assert.deepEqual(body.sources.map((x) => x.platform), ['twitch', 'youtube', 'kick']);
});

test('top-streamers engine: focus-game detection and ranking by viewers (unit, stubbed data only)', async () => {
  const engine = require('../src/topStreamers');
  assert.equal(engine.isFocusGame('Grand Theft Auto V'), true);
  assert.equal(engine.isFocusGame('Fortnite'), true);
  assert.equal(engine.isFocusGame('Call of Duty: Warzone'), true);
  assert.equal(engine.isFocusGame('Minecraft'), false);
  assert.equal(engine.isFocusGame('Just Chatting'), false);

  const ranked = engine.rankTopStreams([
    { platform: 'twitch', name: 'SmallStreamer', game: 'Minecraft', viewers: 500, focus: false, streamUrl: '', clips: [] },
    { platform: 'youtube', name: 'BigGTA', game: 'Grand Theft Auto V', viewers: 42000, focus: true, streamUrl: '', clips: [] },
    { platform: 'kick', name: 'MidFortnite', game: 'Fortnite', viewers: 12000, focus: true, streamUrl: '', clips: [] },
    { platform: 'twitch', name: 'BiggerJustChatting', game: 'Just Chatting', viewers: 90000, focus: false, streamUrl: '', clips: [] },
  ], 3);
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].name, 'BiggerJustChatting');
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[1].name, 'BigGTA');
  assert.equal(ranked[2].name, 'MidFortnite');
});

test('publish channels: all nine channels listed with honest statuses (no tokens set in tests)', async () => {
  const channels = await (await fetch(`${base}/api/publish/channels`)).json();
  assert.equal(channels.length, 9);
  const byId = Object.fromEntries(channels.map((c) => [c.id, c]));
  assert.equal(byId['twitch'].status, 'not-supported');
  assert.equal(byId['facebook-personal'].status, 'worker');
  assert.equal(byId['tapin'].status, 'worker');
  assert.equal(byId['discord'].status, 'needs-setup');
  assert.equal(byId['youtube'].status, 'needs-setup');
  assert.equal(byId['tiktok'].status, 'needs-setup');
  assert.equal(byId['instagram'].status, 'needs-setup');
  assert.equal(byId['facebook-page'].status, 'needs-setup');
  assert.equal(byId['facebook-fans'].status, 'needs-setup');
});

test('publish queue: admin gating, enqueue one clip, run skips unconnected channels, worker marks a job posted', async () => {
  // No token -> 401 on queue and run.
  assert.equal((await fetch(`${base}/api/admin/publish-queue`)).status, 401);
  assert.equal((await fetch(`${base}/api/admin/publish/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } })).status, 401);

  const clip = {
    title: 'Speed 1v5 clutch',
    gamer: 'IShowSpeed',
    game: 'Fortnite',
    clipUrl: 'https://www.youtube.com/watch?v=testclip123',
  };
  const enq = await fetch(`${base}/api/admin/publish/enqueue`, {
    method: 'POST', headers: authHeaders(), body: JSON.stringify(clip),
  });
  assert.equal(enq.status, 200);
  const enqBody = await enq.json();
  // 8 publishable channels (all except Twitch, which cannot publish clips).
  assert.equal(enqBody.created, 8);
  assert.equal(enqBody.clips, 1);

  // Enqueue the same clip again -> nothing new (pending jobs already exist).
  const enq2 = await fetch(`${base}/api/admin/publish/enqueue`, {
    method: 'POST', headers: authHeaders(), body: JSON.stringify(clip),
  });
  assert.equal((await enq2.json()).created, 0);

  const queue = await (await fetch(`${base}/api/admin/publish-queue`, { headers: authHeaders() })).json();
  assert.equal(queue.length, 8);
  assert.ok(queue.every((j) => j.status === 'pending'));

  // Run: nothing is connected in tests, so nothing is attempted — all skipped, none falsely posted.
  const run = await fetch(`${base}/api/admin/publish/run`, { method: 'POST', headers: authHeaders() });
  assert.equal(run.status, 200);
  const runBody = await run.json();
  assert.equal(runBody.attempted, 0);
  assert.equal(runBody.posted, 0);
  assert.equal(runBody.skipped, 8);

  // Worker marks one job posted — the queue records it.
  const target = queue[0];
  const done = await fetch(`${base}/api/admin/publish/${target.id}/done`, {
    method: 'POST', headers: authHeaders(), body: JSON.stringify({ note: 'Posted to TikTok by the worker.' }),
  });
  assert.equal(done.status, 200);
  assert.equal((await done.json()).status, 'posted');

  const after = await (await fetch(`${base}/api/admin/publish-queue`, { headers: authHeaders() })).json();
  assert.equal(after.filter((j) => j.status === 'posted').length, 1);
  assert.equal(after.filter((j) => j.status === 'pending').length, 7);

  // Unknown job id -> 404.
  const missing = await fetch(`${base}/api/admin/publish/000000000000000000000000/done`, {
    method: 'POST', headers: authHeaders(), body: JSON.stringify({}),
  });
  assert.equal(missing.status, 404);
});

test('profiles: validation, create, duplicate, clips on the page, edit PIN gating', async () => {
  // List starts empty.
  const empty = await (await fetch(`${base}/api/profiles`)).json();
  assert.deepEqual(empty, []);

  // Validation: bad name, short PIN, bad avatar, bad theme song -> 400.
  const badCases = [
    [{ name: 'x', pin: 'test-pin-1234' }, 'name too short'],
    [{ name: 'ClipQueen99', pin: 'abc' }, 'PIN too short'],
    [{ name: 'ClipQueen99', pin: 'test-pin-1234', avatarUrl: 'https://example.com/pic.txt' }, 'avatar not an image'],
    [{ name: 'ClipQueen99', pin: 'test-pin-1234', avatarUrl: 'http://example.com/pic.jpg' }, 'avatar not https'],
    [{ name: 'ClipQueen99', pin: 'test-pin-1234', themeSongUrl: 'https://example.com/song.mp3' }, 'theme not a music host'],
  ];
  for (const [payload, why] of badCases) {
    const r = await fetch(`${base}/api/profiles`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    assert.equal(r.status, 400, why);
  }

  // Good create -> 201, and no PIN material ever leaks in the response.
  const create = await fetch(`${base}/api/profiles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'ClipQueen99', pin: 'test-pin-1234',
      avatarUrl: 'https://example.com/pic.jpg',
      themeSongUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      themeSongTitle: 'Test Theme', bio: 'Test bio',
    }),
  });
  assert.equal(create.status, 201);
  const created = await create.json();
  assert.equal(created.name, 'ClipQueen99');
  assert.equal(created.bio, 'Test bio');
  assert.equal(created.avatarUrl, 'https://example.com/pic.jpg');
  assert.equal(created.themeSongTitle, 'Test Theme');
  assert.ok(!('pinHash' in created) && !('pinSalt' in created) && !('pin' in created), 'no PIN material in the response');

  // Same name, different case -> 409.
  const dup = await fetch(`${base}/api/profiles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'clipqueen99', pin: 'other-pin-9999' }),
  });
  assert.equal(dup.status, 409);

  // Unknown profile -> 404.
  assert.equal((await fetch(`${base}/api/profiles/nobodyhere`)).status, 404);

  // A clip posted under the profile name shows on their page.
  const clip = await postClip({
    title: 'ClipQueen99 clutch moment', gamer: 'Jynxzi', game: 'Rainbow Six Siege',
    clipUrl: 'https://clips.twitch.tv/ClipQueen99-abc', submittedBy: 'ClipQueen99',
  });
  assert.equal(clip.status, 201);
  const page = await (await fetch(`${base}/api/profiles/ClipQueen99`)).json();
  assert.equal(page.profile.name, 'ClipQueen99');
  assert.equal(page.clips.length, 1);
  assert.equal(page.clips[0].title, 'ClipQueen99 clutch moment');

  // Edit with the wrong PIN -> 401, nothing changes.
  const wrongPin = await fetch(`${base}/api/profiles/ClipQueen99`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: 'wrong-pin', bio: 'Hacked bio' }),
  });
  assert.equal(wrongPin.status, 401);
  const unchanged = await (await fetch(`${base}/api/profiles/ClipQueen99`)).json();
  assert.equal(unchanged.profile.bio, 'Test bio');

  // Edit with the right PIN -> 200, bio updates, avatar stays.
  const edit = await fetch(`${base}/api/profiles/ClipQueen99`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: 'test-pin-1234', bio: 'New bio' }),
  });
  assert.equal(edit.status, 200);
  const edited = await edit.json();
  assert.equal(edited.bio, 'New bio');
  assert.equal(edited.avatarUrl, 'https://example.com/pic.jpg');

  // Edit an unknown profile -> 404.
  const noProfile = await fetch(`${base}/api/profiles/nobodyhere`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: 'test-pin-1234', bio: 'x' }),
  });
  assert.equal(noProfile.status, 404);

  // List now shows the one profile.
  const list = await (await fetch(`${base}/api/profiles`)).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'ClipQueen99');

  // The profile page serves as HTML.
  const profilePage = await fetch(`${base}/u/ClipQueen99`);
  assert.equal(profilePage.status, 200);
  const profileHtml = await profilePage.text();
  assert.match(profileHtml, /Loading this clipper/);
});

test('ask twin: admin gating, validation, honest setup state with no token configured', async () => {
  // No admin token -> 401.
  const noAuth = await fetch(`${base}/api/admin/twin-assist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Clutch play', streamer: 'Clix' }),
  });
  assert.equal(noAuth.status, 401);

  // Admin but no clip -> 400.
  const empty = await fetch(`${base}/api/admin/twin-assist`, {
    method: 'POST', headers: authHeaders(), body: JSON.stringify({}),
  });
  assert.equal(empty.status, 400);

  // Admin + clip, but TWIN_AGENT_TOKEN unset in tests -> honest setup
  // state, never a crash and never fake captions.
  const res = await fetch(`${base}/api/admin/twin-assist`, {
    method: 'POST', headers: authHeaders(),
    body: JSON.stringify({
      title: 'Clix loses it at Buffalo Wild Wings', streamer: 'Clix',
      game: 'Fortnite', platform: 'TikTok',
      campaignRules: 'Caption must include #Clix #BWW #bwwpartner. Submit within 30 minutes.',
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.setup, true);
  assert.match(data.error, /TWIN_AGENT_TOKEN/);

  // Admin page carries the Ask Twin panel.
  const adminHtml = await (await fetch(`${base}/admin`)).text();
  assert.match(adminHtml, /Ask Twin/);
  assert.match(adminHtml, /twin-rules/);
});


test('agent desk: Christy/Amber/Gunzz lanes, five categories, sample MP4s, honest Whop blocker', async () => {
  const body = await (await fetch(`${base}/api/agents`)).json();
  assert.deepEqual(body.agents.map((a) => a.id), ['christy', 'amber', 'gunzz', 'destiny']);
  assert.equal(body.categories.length, 5);
  assert.deepEqual(body.categories.map((c) => c.id), ['gta', 'fortnite', 'call-of-duty', 'just-chatting-irl', 'minecraft']);
  assert.equal(body.sampleClips.length, 4);
  assert.equal(body.whop.canSubmitWhopBounty, false);
  assert.match(body.whop.blocker, /WHOP_USER_OAUTH_TOKEN/);
  for (const clip of body.sampleClips) {
    const res = await fetch(`${base}${clip.videoUrl}`, { headers: { Range: 'bytes=0-99' } });
    assert.ok([200, 206].includes(res.status), `${clip.videoUrl} playable`);
    assert.match(res.headers.get('content-type') || '', /video\/mp4/);
  }
});

test('top25: five categories, honestly empty with no API keys', async () => {
  const body = await (await fetch(`${base}/api/top25`)).json();
  assert.equal(body.categoryLimit, 25);
  assert.equal(body.categories.length, 5);
  assert.ok(body.categories.every((c) => c.count === 0 && c.streamers.length === 0));
  assert.deepEqual(body.bestScored, []);
  assert.ok(body.sources.every((x) => x.status === 'not-configured'));
});

test('agent ranking unit: Top 25 cap, agent lanes, best-scored only', async () => {
  const engine = require('../src/topStreamers');
  const { bestScoredByCategory, scoreClip } = require('../src/agents');
  const rows = [];
  for (let i = 1; i <= 30; i += 1) {
    rows.push(engine.streamer('twitch', {
      name: `Fort${i}`, game: 'Fortnite', viewers: i * 1000,
      streamUrl: `https://www.twitch.tv/fort${i}`,
      clips: [{ title: `clip ${i}`, url: `https://clips.twitch.tv/fort${i}`, views: i * 10000 }],
    }));
  }
  rows.push(engine.streamer('youtube', {
    name: 'GtaStar', game: 'Grand Theft Auto V', viewers: 50000,
    streamUrl: 'https://www.youtube.com/watch?v=x',
    clips: [{ title: 'gta moment', url: 'https://www.youtube.com/watch?v=y', views: 900000 }],
  }));
  const cats = engine.rankCategories(rows, 25);
  const fortnite = cats.find((c) => c.id === 'fortnite');
  assert.equal(fortnite.count, 25);
  assert.equal(fortnite.agent, 'amber');
  assert.equal(fortnite.streamers[0].name, 'Fort30');
  assert.equal(fortnite.streamers[0].rank, 1);
  assert.ok(fortnite.streamers[0].bestClip.score > 70);
  const gta = cats.find((c) => c.id === 'gta');
  assert.equal(gta.agent, 'gunzz');
  const best = bestScoredByCategory(cats);
  assert.equal(best.length, 2);
  assert.ok(best.every((b) => b.score > 0 && b.clip.url));
  assert.equal(scoreClip({ viewers: 10, rank: 25, category: '' }, { url: '', views: 0 }), 0);
});

test('whop gate unit: only best-scored, joined, rights-confirmed, posted clips submit', async () => {
  const { evaluateWhopSubmission } = require('../src/whop');
  const cfg = { whopMinScore: 70, whopUserOAuthToken: '' };
  const best = { category: { id: 'fortnite' }, streamer: { name: 'Fort30', game: 'Fortnite' }, clip: { title: 'clip', url: 'https://clips.twitch.tv/x' }, score: 88 };
  const campaign = { campaignId: 'bnty_test', title: 'Test', category: 'fortnite', keywords: '', minScore: 70, joined: true, rightsConfirmed: true, active: true };
  const blocked = evaluateWhopSubmission(cfg, campaign, best, '');
  assert.equal(blocked.eligible, false);
  assert.ok(blocked.blockers.some((b) => /not posted/.test(b)));
  assert.ok(blocked.blockers.some((b) => /WHOP_USER_OAUTH_TOKEN/.test(b)));
  const low = evaluateWhopSubmission({ ...cfg, whopUserOAuthToken: 'user-token' }, campaign, { ...best, score: 40 }, 'https://www.tiktok.com/@dolo45/video/1');
  assert.equal(low.eligible, false);
  assert.ok(low.blockers.some((b) => /below the minimum/.test(b)));
  const ok = evaluateWhopSubmission({ ...cfg, whopUserOAuthToken: 'user-token' }, campaign, best, 'https://www.tiktok.com/@dolo45/video/1');
  assert.equal(ok.eligible, true);
  assert.equal(ok.route, 'whop-api');
});

test('agent run admin gating + honest no-key run; whop campaign registration', async () => {
  assert.equal((await fetch(`${base}/api/admin/agents/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  const run = await fetch(`${base}/api/admin/agents/run`, { method: 'POST', headers: authHeaders(), body: '{}' });
  assert.equal(run.status, 200);
  const runBody = await run.json();
  assert.equal(runBody.jobsCreated, 0);
  assert.equal(runBody.whopJobsCreated, 0);
  assert.ok(runBody.blockers.some((b) => /twitch: not-configured/.test(b)));
  assert.ok(runBody.blockers.some((b) => /WHOP_USER_OAUTH_TOKEN/.test(b)));

  const created = await fetch(`${base}/api/admin/whop/campaigns`, {
    method: 'POST', headers: authHeaders(),
    body: JSON.stringify({ title: 'Test Fortnite campaign', category: 'fortnite', minScore: 80, joined: true, rightsConfirmed: false }),
  });
  assert.equal(created.status, 201);
  const list = await (await fetch(`${base}/api/whop/campaigns`)).json();
  assert.equal(list.campaigns.length, 1);
  assert.equal(list.campaigns[0].minScore, 80);
  assert.equal(list.whop.canSubmitWhopBounty, false);
});
