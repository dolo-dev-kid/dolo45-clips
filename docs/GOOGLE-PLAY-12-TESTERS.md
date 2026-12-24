# Dolo45 Clips — Google Play prep (12 testers / 14 days) + $500 goal

Real deal only: no demo metrics anywhere. Earnings shown in admin
analytics and `/api/goal` come from recorded job stats.

## $500 goal math (Whop / Content Rewards)
- Typical clipping pay ≈ $1 per 1,000 verified views (campaign sets
  its own rate, minimums and caps; 10% Content Rewards fee).
- $500 ≈ 500,000 paid views at $1/1k, or 250,000 at $2/1k.
- Only the best-scored clip per category submits (score ≥ campaign
  minimum, default 70). Weak clips never submit — they don't earn.
- Track it live: homepage $500 Goal, admin → Earnings Analytics
  (per clip / agent / platform / category, Whop views + revenue).
- Record real stats per job: `POST /api/admin/agent-jobs/:id/stats`
  `{views, revenueUsd}` from the Whop/platform dashboard.

## Keys/accounts still needed (Render Environment, new workspace)
1. `GROQ_API_KEY` — same Groq key as the five agent services.
   Without it agents use labeled persona templates.
2. `TWITCH_CLIENT_ID` + `TWITCH_CLIENT_SECRET` (dev.twitch.tv),
   `YOUTUBE_API_KEY` (Google Cloud), `KICK_CLIENT_ID` +
   `KICK_CLIENT_SECRET` — Top 5×5 discovery. No keys = empty board,
   never fake streamers.
3. `MONGODB_URI` — feed posting, job queue, analytics persistence.
4. Admin PIN — starter PIN at /admin forces Wesley to save his own hashed PIN; admin/analytics locked until then.
5. Whop: join campaigns, register them in admin (joined + rights
   confirmed), `WHOP_USER_OAUTH_TOKEN` (scope
   `bounty:submission:create`) for API submission. Account API key
   alone cannot submit. contentrewards.com = worker/manual submit.

## Google Play closed test — 12 testers, 14 days
Same pattern as Tap In. Wesley already has Play Console identity
verified. For Dolo45 Clips as its own listing:
1. Signed AAB (Gunzz pulls/builds per Wesley's route — do not build
   signed AAB unless Wesley re-asks), package name, version bump.
2. Store listing: title, short/full description, icon 512×512,
   feature graphic 1024×500, phone screenshots (agent desk, Top 5,
   MP4 players, $500 goal), category Entertainment.
3. Privacy policy URL (public page), data safety form (account?
   analytics? user content = clip links), content rating (IARC),
   target audience, ads declaration.
4. UGC rules in-app: report/block, clip link moderation (admin
   remove exists), terms.
5. Closed track: upload AAB, add 12+ tester Google emails (collect
   15–20, some drop), send opt-in link, testers install and stay
   opted in 14 continuous days, then apply for production access
   with tester feedback summary.
6. Testers flood daily: open app, talk to agents, watch MP4s,
   submit a clip link, report bugs — real usage, not installs only.

## Proof / test run
`node scripts/proof.js [baseUrl]` — hits health, agents, chat,
top5, goal, whop queue and the 4 agent MP4s on the live site and
prints real status/metrics (zeros are honest zeros). Use the output
when charging clients: it proves the service runs; earnings proof
comes from admin analytics once campaigns pay.
