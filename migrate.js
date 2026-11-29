/**
 * Migration runner for Database/migrations/*.sql
 *
 * Usage:
 *   node migrate.js 20261129002_auth_tokens.sql
 *   node migrate.js 20261129002_auth_tokens.sql --dry-run
 *
 * Works against either a single DATABASE_URL (Render's format, SSL on) or the
 * individual DB_* variables, matching Database/pg.js. The whole file is sent as
 * one statement batch so DO $$ ... $$ blocks, dollar quoting and explicit
 * BEGIN/COMMIT keep working (splitting on ';' breaks them).
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { Pool } = require('pg');

const migrationsDirectory = path.join(__dirname, 'Database', 'migrations');

const useConnectionString = !!process.env.DATABASE_URL;

const pool = new Pool(
  useConnectionString
    ? {
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
      }
    : {
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT) || 5432,
        database: process.env.DB_NAME || 'eblood',
        user: process.env.DB_USER || 'postgres',
        password: process.env.DB_PASSWORD || '',
      }
);

async function run() {
  const migrationFile = process.argv[2];
  const dryRun = process.argv[3] === '--dry-run';

  if (!migrationFile || path.basename(migrationFile) !== migrationFile) {
    throw new Error('Pass one migration filename from Database/migrations.');
  }

  const migrationPath = path.join(migrationsDirectory, migrationFile);
  if (!fs.existsSync(migrationPath) || path.extname(migrationFile) !== '.sql') {
    throw new Error(`Migration file not found: ${migrationFile}`);
  }

  const sql = fs.readFileSync(migrationPath, 'utf8');

  if (dryRun) {
    console.log(`Validated ${migrationFile}: ${sql.length} bytes, ${(sql.match(/;/g) || []).length} statement separators`);
    return;
  }

  if (!useConnectionString) {
    for (const variable of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) {
      if (!process.env[variable]) {
        throw new Error(`Missing required environment variable: ${variable}`);
      }
    }
  }

  const client = await pool.connect();
  try {
    // One batch: PostgreSQL runs it atomically unless the file commits itself.
    await client.query(sql);
    console.log(`Applied migration ${migrationFile} against ${useConnectionString ? 'DATABASE_URL' : `${process.env.DB_HOST}/${process.env.DB_NAME}`}`);
  } finally {
    await client.release();
  }
}

run()
  .catch((error) => {
    console.error('Migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end().catch(() => {}));
