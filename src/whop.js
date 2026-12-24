// Dolo45 Clips — Whop / Content Rewards submission gate.
//
// Honest account/API limits:
// - Whop bounty submissions (POST /bounty_submissions) need a USER
//   OAuth credential with bounty:submission:create. An account API
//   key can read campaigns but cannot author a submission.
// - Content Rewards campaigns hosted on contentrewards.com are not
//   submitted through this API here; they become worker/manual jobs
//   with the campaign link and the posted clip URL.
// - Only the best-scored clip per category is considered, only at or
//   above the campaign minimum score, only for a campaign Wesley has
//   joined, and only when campaign source/rights are confirmed and
//   the clip is already posted (postedUrl). Everything else is
//   blocked with the reason written on the job.
'use strict';

function whopStatus(cfg) {
  return {
    accountApiKeyConfigured: Boolean(cfg.whopApiKey),
    userOAuthConfigured: Boolean(cfg.whopUserOAuthToken),
    minScore: cfg.whopMinScore,
    canReadCampaigns: Boolean(cfg.whopApiKey || cfg.whopUserOAuthToken),
    canSubmitWhopBounty: Boolean(cfg.whopUserOAuthToken),
    blocker: cfg.whopUserOAuthToken
      ? ''
      : 'Whop submissions need Wesley’s Whop user OAuth token (WHOP_USER_OAUTH_TOKEN, scope bounty:submission:create). An account API key alone cannot author a submission.',
    contentRewardsNote: 'Content Rewards campaigns on contentrewards.com submit through the worker/manual path with the posted link — no fake API submit.',
  };
}

function campaignMatches(campaign, best) {
  if (!campaign || !campaign.active || !campaign.joined) return false;
  if (campaign.category && campaign.category !== best.category.id) return false;
  const keywords = String(campaign.keywords || '')
    .split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (!keywords.length) return true;
  const hay = `${best.streamer.name} ${best.streamer.game} ${best.clip.title} ${best.category.name}`.toLowerCase();
  return keywords.some((k) => hay.includes(k));
}

// Decide, for one best-scored clip + one campaign, whether a Whop
// submission job may be created and what blocks it.
function evaluateWhopSubmission(cfg, campaign, best, postedUrl) {
  const minScore = Math.max(cfg.whopMinScore || 70, campaign.minScore || 0);
  const blockers = [];
  if (!campaign.joined) blockers.push('Campaign not joined on Wesley’s Whop/Content Rewards account.');
  if (!campaign.rightsConfirmed) blockers.push('Campaign source/rights not confirmed — do not submit somebody else’s footage without permission.');
  if (best.score < minScore) blockers.push(`Score ${best.score} is below the minimum ${minScore} — only best-scored clips submit.`);
  if (!postedUrl) blockers.push('Clip is not posted yet — post the credited clip first, then submit the posted URL.');
  const isWhopBounty = /^bnty_/.test(String(campaign.campaignId || ''));
  if (isWhopBounty && !cfg.whopUserOAuthToken) {
    blockers.push('WHOP_USER_OAUTH_TOKEN is not set — Whop will not accept a submission from an account API key.');
  }
  return {
    eligible: blockers.length === 0,
    blockers,
    minScore,
    route: isWhopBounty ? 'whop-api' : 'worker-manual',
  };
}

// Real Whop API submit. Only called for an eligible bnty_ campaign
// with a user OAuth token. Returns the Whop submission id/state.
async function submitWhopBounty(cfg, campaign, best, postedUrl, fetchImpl) {
  const fetchFn = fetchImpl || fetch;
  const res = await fetchFn(`${cfg.whopApiBase}/bounty_submissions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.whopUserOAuthToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      bounty_id: campaign.campaignId,
      deliverable: {
        urls: [postedUrl],
        caption: best.clip.caption || best.clip.title || '',
      },
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body && (body.message || body.error) ? String(body.message || body.error) : `HTTP ${res.status}`;
    throw new Error(`Whop submission failed: ${msg}`);
  }
  return { id: body.id || '', state: body.state || body.status || 'submitted' };
}

// Read joined/available clipping bounties when a key/token exists.
// Never invents campaigns: no credential = not-configured.
async function listWhopCampaigns(cfg, fetchImpl) {
  const token = cfg.whopApiKey || cfg.whopUserOAuthToken;
  if (!token) {
    return { status: 'not-configured', detail: 'Set WHOP_API_KEY (read) and WHOP_USER_OAUTH_TOKEN (submit).', campaigns: [] };
  }
  const fetchFn = fetchImpl || fetch;
  try {
    const url = `${cfg.whopApiBase}/bounties?business_goal_type=clipping&status=open`;
    const res = await fetchFn(url, { headers: { Authorization: `Bearer ${token}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Whop bounties HTTP ${res.status}`);
    const rows = Array.isArray(body.data) ? body.data : (Array.isArray(body) ? body : []);
    return {
      status: 'ok',
      detail: '',
      campaigns: rows.map((b) => ({
        campaignId: b.id || '',
        title: b.title || '',
        status: b.status || '',
        businessGoalType: b.business_goal_type || '',
      })),
    };
  } catch (err) {
    return { status: 'error', detail: String(err.message || err), campaigns: [] };
  }
}

module.exports = { whopStatus, campaignMatches, evaluateWhopSubmission, submitWhopBounty, listWhopCampaigns };
