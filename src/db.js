// Dolo45 Clips — MongoDB connection with background reconnect.
// The server must start and serve the page + /health even if Mongo is
// briefly down. NEVER process.exit on a Mongo failure — connect in the
// background and keep retrying.
const mongoose = require('mongoose');
const config = require('./config');

let connected = false;
let retryTimer = null;
let attempt = 0;

function connectDb() {
  if (connected) return Promise.resolve(mongoose.connection);
  if (!config.mongoUri) {
    console.warn('[dolo45-clips] MONGODB_URI not set — running without a database; clips will answer with a clear error and the page still loads');
    return Promise.resolve(null);
  }
  attempt += 1;
  return mongoose.connect(config.mongoUri, { dbName: config.mongoDbName })
    .then(() => {
      connected = true;
      attempt = 0;
      console.log('[dolo45-clips] MongoDB connected, db =', config.mongoDbName);
      return mongoose.connection;
    })
    .catch((err) => {
      // Do NOT throw, do NOT exit — schedule a retry.
      const delayMs = Math.min(30000, 2000 * Math.pow(2, Math.min(attempt, 4)));
      console.error(`[dolo45-clips] MongoDB connect failed (attempt ${attempt}): ${err.message} — retrying in ${delayMs / 1000}s`);
      if (!retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          connectDb();
        }, delayMs);
        retryTimer.unref();
      }
      return null;
    });
}

mongoose.connection.on('disconnected', () => {
  if (connected) {
    connected = false;
    console.error('[dolo45-clips] MongoDB disconnected — retrying in the background');
    connectDb();
  }
});

function dbStatus() {
  return mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
}

function isConnected() {
  return mongoose.connection.readyState === 1;
}

module.exports = { connectDb, dbStatus, isConnected };
