// db.js
// Stores daily issues in Postgres (Neon free tier), so they survive Render restarts.

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }, // Neon requires SSL
  max: 3,
});

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS digests (
      date DATE PRIMARY KEY,
      generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      items JSONB NOT NULL
    )
  `);
}

async function saveDigest(date, items) {
  await pool.query(
    `INSERT INTO digests (date, items) VALUES ($1, $2)
     ON CONFLICT (date) DO UPDATE SET items = EXCLUDED.items, generated_at = now()`,
    [date, JSON.stringify(items)]
  );
}

async function listDigests(limit = 60) {
  const { rows } = await pool.query(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, items
       FROM digests ORDER BY date DESC LIMIT $1`,
    [limit]
  );
  return rows;
}

async function getDigest(date) {
  const { rows } = await pool.query(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date, items
       FROM digests WHERE date = $1`,
    [date]
  );
  return rows[0] || null;
}

async function hasDigest(date) {
  const { rowCount } = await pool.query('SELECT 1 FROM digests WHERE date = $1', [date]);
  return rowCount > 0;
}

module.exports = { init, saveDigest, listDigests, getDigest, hasDigest };
