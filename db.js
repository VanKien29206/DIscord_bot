const mysql = require("mysql2/promise");

const rawPool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "discord_bot",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  connectTimeout: 10000,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  maxIdle: 10,
  idleTimeout: 60000,
});

const RETRYABLE_DB_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "PROTOCOL_CONNECTION_LOST",
  "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR",
  "ER_CON_COUNT_ERROR",
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err) {
  return !!(err && RETRYABLE_DB_CODES.has(err.code));
}

async function runWithRetry(fn, retries = 2, retryDelayMs = 400) {
  let lastErr;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;

      if (!isRetryableError(err) || attempt === retries) {
        if (isRetryableError(err)) {
          err.isDbUnavailable = true;
        }
        throw err;
      }

      await sleep(retryDelayMs * (attempt + 1));
    }
  }

  throw lastErr;
}

async function query(sql, params = []) {
  return runWithRetry(() => rawPool.query(sql, params), 2, 500);
}

async function execute(sql, params = []) {
  return runWithRetry(() => rawPool.execute(sql, params), 2, 500);
}

async function waitForReady(options = {}) {
  const retries = Number.isInteger(options.retries) ? options.retries : 10;
  const intervalMs = Number.isInteger(options.intervalMs) ? options.intervalMs : 2000;

  for (let i = 0; i <= retries; i++) {
    try {
      await rawPool.query("SELECT 1");
      return true;
    } catch (err) {
      if (!isRetryableError(err)) {
        throw err;
      }
      if (i === retries) {
        return false;
      }
      await sleep(intervalMs);
    }
  }

  return false;
}

module.exports = {
  query,
  execute,
  end: (...args) => rawPool.end(...args),
  waitForReady,
  isRetryableError,
};
