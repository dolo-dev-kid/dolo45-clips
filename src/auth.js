// Dolo45 Clips — admin auth.
// One personal PIN (CLIPS_ADMIN_PIN) signs in at /admin and gets a
// JWT admin session (7 days). There is no username, no Tap In
// link-up — this page is for Wesley (Dolo45) to run the clips feed.
// The PIN and the token are never logged.
const jwt = require('jsonwebtoken');
const config = require('./config');

function adminEnabled() {
  return Boolean(config.adminPin);
}

// Returns the role a PIN unlocks: 'admin' or null. A wrong PIN and an
// unset PIN both return null — never say which one it was.
function checkPin(pin) {
  if (!pin) return null;
  if (config.adminPin && pin === config.adminPin) return 'admin';
  return null;
}

function signAdminToken(who) {
  return jwt.sign(
    { admin: true, who: who || 'admin' },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn },
  );
}

function verifyAdminToken(token) {
  const payload = jwt.verify(token, config.jwtSecret);
  if (!payload || payload.admin !== true) throw new Error('Not an admin token');
  return payload;
}

// Required admin auth: local admin session JWT. 401 when missing,
// invalid, or expired. Never reveals why.
function requireAdmin(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Admin login required' });
    verifyAdminToken(token);
    return next();
  } catch (e) {
    return res.status(401).json({ error: 'Admin login required' });
  }
}

module.exports = { adminEnabled, checkPin, signAdminToken, verifyAdminToken, requireAdmin };
