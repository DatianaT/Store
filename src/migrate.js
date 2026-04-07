const fs = require('fs');
const path = require('path');
const db = require('./db');

const migrationsDir = path.join(__dirname, '..', 'migrations');

function ensureMigrationsTable() {
  db.prepare(`
    CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      run_at TEXT NOT NULL
    )
  `).run();
}

function getRanMigrations() {
  ensureMigrationsTable();
  return new Set(
    db.prepare('SELECT name FROM migrations ORDER BY id').all().map((row) => row.name)
  );
}

function run() {
  if (!fs.existsSync(migrationsDir)) {
    console.log('No migrations directory, nothing to migrate.');
    return;
  }

  const ran = getRanMigrations();
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  db.exec('BEGIN');
  try {
    for (const file of files) {
      if (ran.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      console.log('Running migration:', file);
      db.exec(sql);
      db.prepare("INSERT INTO migrations (name, run_at) VALUES (?, datetime('now'))").run(file);
    }
    db.exec('COMMIT');
    console.log('Migrations completed.');
  } catch (e) {
    db.exec('ROLLBACK');
    console.error('Migration failed:', e);
    process.exit(1);
  }
}

run();

