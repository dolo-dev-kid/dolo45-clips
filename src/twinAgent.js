// Dolo45 Clips — "Ask Twin" client.
// Calls Wesley's Twin Agent service (POST /api/clips/assist) for
// captions, hashtags, a posting-time suggestion, and a compliance
// checklist against campaign rules. Server-to-server only: the
// service token never reaches the browser. Every failure is a
// graceful, honest message — nothing is faked when Twin is down or
// his model key is not plugged in yet.
const config = require('./config');

function twinConfigured() {
  return Boolean(config.twinAgentUrl && config.twinAgentToken);
}

async function askTwin(clip) {
  if (!twinConfigured()) {
    return { setup: true, error: 'Ask Twin is not wired up yet — set TWIN_AGENT_URL and TWIN_AGENT_TOKEN in this app\'s environment (the token must match SERVICE_TOKEN on twin-agent).' };
  }
  let r;
  try {
    // 75s: twin-agent is on Render free tier and may need to wake up.
    r = await fetch(`${config.twinAgentUrl}/api/clips/assist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.twinAgentToken}`,
      },
      body: JSON.stringify(clip),
      signal: AbortSignal.timeout(75000),
    });
  } catch (e) {
    return { error: 'Could not reach Twin right now — he may be waking up on Render. Wait a few seconds and ask again.' };
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) {
    return { error: 'Twin rejected the service token — TWIN_AGENT_TOKEN here must match SERVICE_TOKEN on twin-agent.' };
  }
  if (!r.ok && !data.setup) {
    return { error: data.error || `Twin answered with an error (${r.status}) — try again.` };
  }
  return data;
}

module.exports = { askTwin, twinConfigured };
