<img src="dolo45-clips-logo.webp" alt="Dolo 45 Clips logo" width="400">

# Dolo45 Clips

A clips feed for Wesley Robinson (Dolo45): post and find the best gaming clips, see who to clip, and learn how clipping pays.

Same house shape as the PG Skillet legacy page — Node + Express + MongoDB (Mongoose). The server starts and serves the page + `/health` even if Mongo is briefly down (it never exits on a database hiccup). The frontend is plain HTML/CSS/JS, no framework. Clips are **links only** — no file uploads, because Render's disk is ephemeral.

## Features

- **Clips feed** — submit a clip (title, gamer/streamer, game, clip link, your name) and browse the feed, newest first. Filter with `?gamer=` and `?game=`. Clip links must be YouTube, TikTok, or Twitch — anything else is rejected with a 400. Nothing is seeded in the database.
- **Top Gamers to Clip** — a static list on the page (not in the DB): IShowSpeed, Kai Cenat, xQc, Jynxzi, CaseOh, N3on, Adin Ross, Ibai Llanos, Ninja, Valkyrae, WestCol, and Hasan Piker, with each one's platform and what makes them clip-worthy — plus the note that GTA VI is the game of the moment, so clip GTA VI moments first.
- **How Clipping Pays** — the real numbers: Whop / Content Rewards ~$1 per 1,000 views from clip one, no follower threshold, minus a 10% platform fee; TikTok Creator Rewards excludes reposts (only original videos 1 min+ earn); YouTube Shorts ~$70–$200 per 1M views; Facebook Content Monetization is invite-only; Instagram Reels pay nothing per view; selling clipping as a service $40–$75 per clip; brand deals come once a page has reach.
- **Scam warning** — never pay to join a clip program (legit ones are free and take their cut out of what you earn); "guaranteed viral" sellers are scams.
- **Admin** — Wesley signs in at `/admin`. First sign-in uses the starter PIN he chose and forces saving his own PIN (4–12 numbers, scrypt-hashed in Mongo settings); every other admin API answers 403 `PIN_CHANGE_REQUIRED` until then. Sessions are indefinite until sign-out or PIN change (change rotates sessions). Voluntary **Change PIN** lives in the panel.
- **Tutorial / onboarding** — new visitors see a first-visit how-to on the homepage (reopen with **📖 How to use this app**); full text in [docs/TUTORIAL.md](docs/TUTORIAL.md), also served at `/tutorial.md`.
- **Top 3 Streamers Right Now** — legacy overall top 3 by live viewers across YouTube, Twitch and Kick.
- **Agent Clip Desk (Christy · Amber · Gunzz)** — the three agents are attached as named lanes: Christy leads Just Chatting/IRL (captions, credit, community), Amber leads Fortnite/Minecraft (trend watch, best-clip picker), Gunzz leads GTA/Call of Duty (gameplay scout, quality check). They rank the **Top 25 live streamers in each of five categories** (GTA, Fortnite, Call of Duty/Warzone, Just Chatting/IRL, Minecraft), score each ranked streamer's best existing clip 0–100, and queue only the **best-scored clip per category** for credited link posting plus an original MP4 promo brief. Playable sample MP4 promos for each agent live at `/videos/christy.mp4`, `/videos/amber.mp4`, `/videos/gunzz.mp4`.
- **Whop / Content Rewards** — register joined campaigns in `/admin`. Only a best-scored clip at/above the campaign minimum (default 70), with campaign source/rights confirmed and the clip already posted, can become a Whop submission. Whop bounty submissions need Wesley's **user OAuth token** (`WHOP_USER_OAUTH_TOKEN`, scope `bounty:submission:create`); an account API key can read campaigns but cannot author a submission. Content Rewards campaigns on contentrewards.com go through the worker/manual submit path. Blocked jobs say exactly why.
- **Clipper Profiles** — every clipper gets their own customizable page (`/u/:name`): a profile picture, a theme song they pick, a bio, and all the clips they posted under that name. Creating a page needs a name + a personal profile PIN (scrypt-hashed, never plain text); edits need that PIN. Pictures and songs are links only — no uploads.
- **Auto-Publish** — every top clip is queued for all nine of Wesley's channels (YouTube, TikTok, Instagram, Facebook Page, Fans page, Facebook personal, Twitch, Discord, Tap In). Discord posts straight from the app by webhook; the rest go out through the posting worker or once the channel is connected. Twitch cannot publish clips at all (no public API) and the page says so.

## Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | — | `{ ok: true, db: "connected" \| "disconnected", app: "dolo45-clips" }` |
| GET | `/api/health` | — | Same as `/health` |
| GET | `/` | — | The clips page |
| GET | `/admin` | — | The admin page (PIN login + clips list with delete) |
| GET | `/api/clips` | — | Clips, newest first (max 200). Filter: `?gamer=` `?game=` (case-insensitive) |
| POST | `/api/clips` | — | Submit a clip: `{ title, gamer, game, clipUrl, submittedBy? }` → 201, or 400 on missing fields / bad clip host |
| POST | `/api/admin/login` | — | `{ pin }` → `{ token, role, mustChangePin }` (indefinite session) or plain 401 |
| GET | `/api/admin/session` | Admin JWT | `{ ok, mustChangePin }` |
| POST | `/api/admin/change-pin` | Admin JWT | `{ currentPin?, newPin }` → fresh `{ token }`; forced after starter sign-in |
| GET | `/api/top-streamers` | — | Current top 3 + Top 25 + categories + per-source status |
| GET | `/api/agents` | — | Christy/Amber/Gunzz lanes, five categories, sample MP4s, Whop state |
| GET | `/api/top25` | — | Top 25 live per category + best-scored clip per category |
| GET | `/api/agent-clips?agent=christy` | — | One agent's category rankings |
| POST | `/api/admin/agents/run` | Admin JWT | One agent finder/publish/Whop pass |
| GET | `/api/admin/agent-jobs` | Admin JWT | Agent job queue |
| POST | `/api/admin/agent-jobs/:id/done` | Admin JWT | Worker reports the real result/posted URL |
| GET | `/api/whop/campaigns` | — | Registered campaigns + Whop blocker state |
| POST | `/api/admin/whop/campaigns` | Admin JWT | Register a joined campaign |
| GET | `/api/admin/whop/discover` | Admin JWT | Read Whop clipping bounties (needs key/token) |
| POST | `/api/admin/top-streamers/refresh` | Admin JWT | Force a fresh pull, bypassing the 15-minute cache |
| GET | `/api/publish/channels` | — | All nine channels + status (`ready` / `needs-setup` / `worker` / `not-supported`) |
| GET | `/api/admin/publish-queue` | Admin JWT | Publish jobs, newest first (max 100) |
| POST | `/api/admin/publish/enqueue` | Admin JWT | Queue the current top clips, or one clip from the body `{ title, gamer, game, clipUrl }` |
| POST | `/api/admin/publish/run` | Admin JWT | One publish pass (Discord posts directly; the rest stay queued) |
| POST | `/api/admin/publish/:id/done` | Admin JWT | Worker marks a job posted |
| POST | `/api/admin/publish/:id/fail` | Admin JWT | Worker marks a job failed with a note |
| GET | `/api/profiles` | — | Public profiles, newest first |
| GET | `/api/profiles/:name` | — | One profile + that clipper's clips |
| POST | `/api/profiles` | — | Create a profile `{ name, pin, bio?, avatarUrl?, themeSongUrl?, themeSongTitle? }` → 201, or 400/409 |
| PUT | `/api/profiles/:name` | — | Edit a profile (needs the profile PIN) |
| GET | `/u/:name` | — | The clipper's page (picture, theme song player, their clips) |
| GET | `/api/admin/clips` | Admin JWT | All clips, newest first |
| DELETE | `/api/admin/clips/:id` | Admin JWT | Remove a clip → `{ ok: true }`, 404 if not found |

## Environment variables

| Name | Required | Notes |
| --- | --- | --- |
| `JWT_SECRET` | Yes, in production | Random secret that signs the admin session token. Set a fresh one; never reuse another app's secret. |
| `MONGODB_URI` | Yes | MongoDB Atlas connection string (shared Tap In cluster). |
| `MONGO_DB_NAME` | No | Defaults to `dolo45-clips`. |
| `PORT` | No | Defaults to `3000`. Render sets this itself. |
| `TWITCH_CLIENT_ID` + `TWITCH_CLIENT_SECRET` | For Top 3 | Free Twitch app at dev.twitch.tv. |
| `YOUTUBE_API_KEY` | For Top 3 | Free YouTube Data API v3 key from Google Cloud Console. |
| `KICK_CLIENT_ID` + `KICK_CLIENT_SECRET` | For Top 3 | Free Kick app (KickDevDocs). Kick has no clips API — Kick streamers link out to their channel. |
| `DISCORD_WEBHOOK_URL` | For auto-publish | Discord server webhook — the only channel the app posts to directly. |
| `YOUTUBE_REFRESH_TOKEN` / `TIKTOK_ACCESS_TOKEN` / `INSTAGRAM_ACCESS_TOKEN` / `FACEBOOK_PAGE_TOKEN` | For auto-publish | One-time OAuth connects, one per channel. Until set, the channel reports `needs-setup` and nothing is attempted. |

Copy `.env.example` to `.env` for local runs. Never commit `.env` or a real PIN. For `MONGODB_URI` locally, either copy the Atlas connection string from the Render dashboard (Environment tab) or run MongoDB on your own machine and use `mongodb://127.0.0.1:27017/dolo45-clips`.

## Run locally

```bash
npm install
cp .env.example .env   # fill in your values
npm start              # http://localhost:3000
npm test               # node --test against in-memory Mongo
```

Tests use `mongodb-memory-server` — real in-memory Mongo, no test data left behind. Tests walk the starter-PIN forced change and save a test-only PIN, never a real one.

## Agent Clip Desk — what it can and cannot do

Christy, Amber and Gunzz find the Top 25 live streamers in five categories and their best clips across YouTube, Twitch and Kick. Honest limits:

- **Found footage is real and credited.** The agents publish links to clips that already exist. They cannot cut brand-new video out of somebody else's raw stream, and they do not download/re-upload another streamer's footage without permission. Twitch's top clips, YouTube's most-viewed recent videos, and Kick's channel link (Kick has no clips API) are what they work with.
- **Original MP4 promos are separate.** Each agent has a playable sample MP4 on the page, and every run creates an original promo brief (agent on camera, own brand/music) for a media worker to generate and report back with the real result URL. Pending means not generated yet — never faked.
- **Every source needs a free key from Wesley's own account** (Twitch app, YouTube API key, Kick app). With no keys the Top 25 is honestly empty. Discord has no public top-streamers list, so it is a publish destination only, never a source.
- **Whop needs Wesley's account.** Join campaigns as Wesley, register them in `/admin` with rights confirmed, post the clip, then submit. Whop API submission additionally needs his user OAuth token; Content Rewards site campaigns submit through the worker/manual path.

## Auto-publish — how clips go out

When the Top 3 refreshes, the best clip of each top streamer is queued for every channel that can take it (all except Twitch). `POST /api/admin/publish/run` posts what the server can post directly (Discord by webhook). Everything else stays in the queue for the posting worker — the same browser/CLI rotation that already posts the spotlights — which marks each job posted or failed through the admin API. A job is only ever marked posted when the post actually went out.

## Deploy on Render (free tier)

1. Push this repo to GitHub (do **not** commit `.env` — the real PIN and secrets live only in Render).
2. In Render: **New → Web Service → Build and deploy from a Git repository**, pick the repo.
3. Settings: **Runtime** Node, **Build Command** `npm install`, **Start Command** `npm start`. Free instance type is fine.
4. **Environment variables** (Render dashboard → Environment): set `JWT_SECRET`, `MONGODB_URI`, and `MONGO_DB_NAME=dolo45-clips`. (`PORT` is set by Render automatically.)
5. Turn on **Auto-Deploy** (on by default) so every push to the main branch redeploys.
6. The service URL will be `https://dolo45-clips.onrender.com` (or your chosen name). Free-tier services sleep after inactivity and wake on the next visit.

## How the admin signs in

1. Open `https://dolo45-clips.onrender.com/admin` (or `http://localhost:3000/admin` locally).
2. First time: enter the starter PIN Wesley chose. You land on **Choose your own PIN** — save a 4–12 number PIN; only then does the panel open.
3. After that, sign in with your saved PIN. You stay signed in until you sign out or change the PIN in the panel (changing it signs out older sessions).

Wrong PIN answers plainly ("Wrong PIN. Please try again."). The saved PIN is scrypt-hashed in Mongo, never logged and never echoed back.

## Live streaming (Goin Global merged 2026-12-24)
Streamer stage on homepage: GO LIVE camera/screen (WebRTC getUserMedia/getDisplayMedia), live rooms, viewer count, stream chat. Engine adapted from dolo-dev-kid/goin-global signaling + Restream relay (no paywall/JWT in Clips yet).
Env: TURN_URL/TURN_USERNAME/TURN_CREDENTIAL (recommended, strict NAT), RESTREAM_STREAM_KEY + RESTREAM_RTMP_URL (optional multistream), FFMPEG_PATH optional.
