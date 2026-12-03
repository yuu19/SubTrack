import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const source = readFileSync(
	new URL('../migrations/0030_subscription_create_idempotency.sql', import.meta.url),
	'utf8'
);
const trigger = source.split('--> statement-breakpoint').map((statement) => statement.trim())
	.find((statement) => statement.startsWith('CREATE TRIGGER '));
if (!trigger) throw new Error('The subscription creation trigger is missing from migration 0030');

// This script runs after local schema push. It opens only a local SQLite file.
const filename = process.env.E2E_DB_PATH ?? fileURLToPath(new URL('../../web/local.db', import.meta.url));
const db = new Database(filename, { fileMustExist: true });
try {
	db.exec(trigger.replace(/^CREATE TRIGGER /, 'CREATE TRIGGER IF NOT EXISTS '));
} finally {
	db.close();
}
