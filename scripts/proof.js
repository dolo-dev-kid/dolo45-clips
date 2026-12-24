// Proof run: real checks against the live service. No demo data —
// zeros/blockers print as-is. Usage: node scripts/proof.js [baseUrl]
'use strict';
const base = (process.argv[2] || 'https://dolo45-clips.onrender.com').replace(/\/$/, '');
async function check(name, path, opts) {
  try {
    const r = await fetch(base + path, opts);
    const ct = r.headers.get('content-type') || '';
    const body = ct.includes('json') ? await r.json() : null;
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} ${r.status}`, body ? JSON.stringify(body).slice(0, 300) : ct);
    return body;
  } catch (e) { console.log(`FAIL ${name} ${e.message}`); return null; }
}
(async () => {
  console.log('Dolo45 Clips proof run —', base, new Date().toISOString());
  await check('health', '/health');
  const agents = await check('agents', '/api/agents');
  if (agents) console.log(' agents:', agents.agents.map((a) => a.id).join(','), '| ai:', agents.ai.engine, '| whop canSubmit:', agents.whop.canSubmitWhopBounty);
  await check('destiny chat', '/api/agents/destiny/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'What is the best clip play for Whop right now?' }),
  });
  const top5 = await check('top5x5', '/api/top5');
  if (top5) console.log(' games:', top5.games.map((g) => `${g.id}:${g.top5.length}`).join(' '),
    '| sources:', top5.sources.map((s) => `${s.platform}=${s.status}`).join(' '));
  await check('goal $500', '/api/goal');
  await check('whop queue', '/api/whop/queue');
  for (const a of ['christy', 'amber', 'gunzz', 'destiny']) {
    await check(`${a}.mp4`, `/videos/${a}.mp4`, { method: 'HEAD' });
  }
})();
