const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { Pool } = require('pg');

const migrationsDirectory = path.join(__dirname, 'Database', 'migrations');

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT) || 5432,
  database: process.env.DB_NAME || 'eblood',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || '',
});

function isPlsqlBlock(sql) {
  const withoutLeadingComments = sql.replace(/^\s*--.*$/gm, '').trim();
  return /^(DECLARE|BEGIN)\b/i.test(withoutLeadingComments);
}

function splitSqlStatements(sql) {
  const statements = [];
  let start = 0;
  let inString = false;
  let inLineComment = false;

  for (let index = 0; index < sql.length; index += 1) {
    const current = sql[index];
    const next = sql[index + 1];

    if (inLineComment) {
      if (current === '\n') inLineComment = false;
      continue;
    }

    if (inString) {
      if (current === "'" && next === "'") {
        index += 1;
      } else if (current === "'") {
        inString = false;
      }
      continue;
    }

    if (current === '-' && next === '-') {
      inLineComment = true;
      index += 1;
    } else if (current === "'") {
      inString = true;
    } else if (current === ';') {
      statements.push(sql.slice(start, index).trim());
      start = index + 1;
    }
  }

  statements.push(sql.slice(start).trim());
  return statements.filter((statement) =>
    statement && statement.replace(/^\s*--.*$/gm, '').trim()
  );
}

function getMigrationStatements(sql) {
  return sql
    .split(/^\s*\/\s*$/m)
    .flatMap((chunk) => {
      const trimmedChunk = chunk.trim();
      if (!trimmedChunk) return [];
      return isPlsqlBlock(trimmedChunk)
        ? [trimmedChunk]
        : splitSqlStatements(trimmedChunk);
    });
}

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
  const statements = getMigrationStatements(sql);
  if (dryRun) {
    console.log(`Validated ${migrationFile}: ${statements.length} statements`);
    return;
  }

  // Check required environment variables
  for (const variable of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) {
    if (!process.env[variable]) {
      throw new Error(`Missing required environment variable: ${variable}`);
    }
  }

  let client;

  try {
    client = await pool.connect();

    for (const statement of statements) {
      await client.query(statement);
    }

    console.log(`Applied migration ${migrationFile}`);
  } catch (err) {
    console.error('Migration failed:', err.message);
    throw err;
  } finally {
    if (client) await client.release();
  }
}

run().catch((error) => {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
});