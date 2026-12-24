// Dolo45 Clips — admin auth (same pattern as Lock In).
// First sign-in uses Wesley's starter PIN. That session can ONLY
// change the PIN: every other admin API answers 403
// PIN_CHANGE_REQUIRED until Wesley saves his own PIN. The saved PIN
// is scrypt-hashed in Mongo settings (never plain text, never
// logged). Sessions are indefinite (no JWT expiry) until sign-out
// or a PIN change, which rotates sessionVersion and invalidates
// every older token.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('./config');
const { Setting } = require('./models');
const { isConnected } = require('./db');

const STARTER_PIN = '0000';
const SETTING_KEY = 'adminPin';

const failures = new Map();
function tooManyFailures(ip) {
  const rec = failures.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.first > 15 * 60 * 1000) { failures.delete(ip); return false; }
  return rec.count >= 10;
}
function recordFailure(ip) {
  const now = Date.now();
  const rec = failures.get(ip);
  if (!rec || now - rec.first > 15 * 60 * 1000) failures.set(ip, { count: 1, first: now });
  else rec.count += 1;
}
function clearFailures(ip) { failures.delete(ip); }

function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 64).toString('hex');
}
function pinMatches(pin, setting) {
  if (!setting || !setting.pinHash || !setting.pinSalt) return false;
  const candidate = Buffer.from(hashPin(pin, setting.pinSalt), 'hex');
  const saved = Buffer.from(setting.pinHash, 'hex');
  return candidate.length === saved.length && crypto.timingSafeEqual(candidate, saved);
}

async function getSetting() {
  return Setting.findOne({ key: SETTING_KEY }).lean();
}
async function ensureSetting() {
  let setting = await getSetting();
  if (!setting) {
    await Setting.updateOne(
      { key: SETTING_KEY },
      { $setOnInsert: { key: SETTING_KEY, pinSalt: '', pinHash: '', mustChangePin: true, sessionVersion: 0 } },
      { upsert: true },
    );
    setting = await getSetting();
  }
  return setting;
}
function mustChange(setting) {
  return !setting || !setting.pinHash || setting.mustChangePin === true;
}

async function checkPin(pin) {
  if (!pin || typeof pin !== 'string') return { ok: false };
  const setting = await ensureSetting();
  if (mustChange(setting)) {
    return pin === STARTER_PIN
      ? { ok: true, mustChangePin: true, setting }
      : { ok: false };
  }
  return pinMatches(pin, setting)
    ? { ok: true, mustChangePin: false, setting }
    : { ok: false };
}

function validNewPin(pin) {
  return typeof pin === 'string' && /^\d{4,12}$/.test(pin) && pin !== STARTER_PIN;
}

async function savePin(newPin) {
  const salt = crypto.randomBytes(16).toString('hex');
  return Setting.findOneAndUpdate(
    { key: SETTING_KEY },
    {
      $set: { pinSalt: salt, pinHash: hashPin(newPin, salt), mustChangePin: false, updatedAt: new Date() },
      $inc: { sessionVersion: 1 },
      $setOnInsert: { key: SETTING_KEY },
    },
    { upsert: true, new: true },
  ).lean();
}

function signAdminToken(setting) {
  return jwt.sign(
    { admin: true, who: 'admin', sv: setting ? setting.sessionVersion || 0 : 0 },
    config.jwtSecret,
  );
}
function verifyAdminToken(token) {
  const payload = jwt.verify(token, config.jwtSecret);
  if (!payload || payload.admin !== true) throw new Error('Not an admin token');
  return payload;
}

const PIN_CHANGE_ALLOWED = ['/api/admin/change-pin', '/api/admin/session'];

async function requireAdmin(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Admin login required' });
    const payload = verifyAdminToken(token);
    if (!isConnected()) {
      return res.status(503).json({ error: 'The database is still connecting — please try again in a moment.' });
    }
    const setting = await getSetting();
    const currentVersion = setting ? setting.sessionVersion || 0 : 0;
    if ((payload.sv || 0) !== currentVersion) {
      return res.status(401).json({ error: 'Admin login required' });
    }
    req.adminMustChangePin = mustChange(setting);
    const path = (req.originalUrl || '').split('?')[0];
    if (req.adminMustChangePin && !PIN_CHANGE_ALLOWED.includes(path)) {
      return res.status(403).json({
        error: 'Please choose your own admin PIN first.',
        code: 'PIN_CHANGE_REQUIRED',
        mustChangePin: true,
      });
    }
    return next();
  } catch (e) {
    return res.status(401).json({ error: 'Admin login required' });
  }
}

module.exports = {
  STARTER_PIN, checkPin, validNewPin, savePin, pinMatches,
  getSetting, mustChange, signAdminToken, verifyAdminToken,
  requireAdmin, tooManyFailures, recordFailure, clearFailures,
};
