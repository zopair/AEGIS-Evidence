#!/usr/bin/env node
/*!
 * Drop-in AEP receipts for an MCP database server (Postgres or SQLite).
 *
 * Wraps the two tools a database MCP server exposes, `db_query` and `db_execute`,
 * so every statement an agent runs emits a signed receipt. The receipt records the
 * SHA-256 of the SQL text and of the returned rows; the rows themselves never enter it.
 *
 *   node integrations/mcp-postgres-sqlite-audit.mjs     # real run against a SQLite file
 *
 * Postgres: pass the query function of the client you already have (the `pg` package
 * is not a dependency of this repository):
 *
 *   import pg from 'pg';
 *   const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
 *   await client.connect();
 *   const { tools } = aepSqlTools(signer, {
 *     execute: (sql, params) => client.query(sql, params).then((r) => r.rows),
 *   });
 *
 * SQLite: pass a wrapper around node:sqlite (Node 22+) or the sqlite3 CLI.
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createReceiptSigner, generateAgentKeys, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { verifyChain } from '../packages/verifier/verify-cli.mjs';

/**
 * @param signer  a signer from createReceiptSigner()
 * @param execute async (sql, params) => rows — any driver; nothing is assumed about it
 */
export function aepSqlTools(signer, { execute, engine = 'sql' }) {
  if (typeof execute !== 'function') throw new TypeError('aepSqlTools: execute(sql, params) is required');

  const query = wrapTool(`${engine}_query`, async ({ sql, params = [] }) => {
    const rows = await execute(sql, params);
    return { engine, rowCount: Array.isArray(rows) ? rows.length : null, rows };
  }, signer);

  const executeStatement = wrapTool(`${engine}_execute`, async ({ sql, params = [] }) => {
    const result = await execute(sql, params);
    return { engine, applied: true, result };
  }, signer);

  return { tools: { query, execute: executeStatement } };
}

async function main() {
  const dir = await mkdtemp(path.join(tmpdir(), 'aep-sql-audit-'));
  const file = path.join(dir, 'ledger.db');

  // A real SQLite database on disk, through node:sqlite (Node 22+).
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file);
  const execute = async (sql, params = []) => {
    const statement = db.prepare(sql);
    const trimmed = sql.trimStart().toUpperCase();
    if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) return statement.all(...params);
    statement.run(...params);
    return [{ applied: true }];
  };

  const { privateKey, publicKey } = await generateAgentKeys();
  const signer = await createReceiptSigner({ agentId: 'agent:db-audit', privateKey, publicKey });
  const { tools } = aepSqlTools(signer, { execute, engine: 'sqlite' });

  console.log(`database: ${file}\n`);

  console.log('sqlite_execute ->', JSON.stringify(await tools.execute({ sql: 'CREATE TABLE payments (id INTEGER PRIMARY KEY, payee TEXT, amount INTEGER)' })));
  console.log('sqlite_execute ->', JSON.stringify(await tools.execute({ sql: 'INSERT INTO payments (payee, amount) VALUES (?, ?)', params: ['ACME', 250] })));
  console.log('sqlite_execute ->', JSON.stringify(await tools.execute({ sql: 'INSERT INTO payments (payee, amount) VALUES (?, ?)', params: ['Globex', 90] })));
  const rows = await tools.query({ sql: 'SELECT payee, amount FROM payments ORDER BY amount DESC' });
  console.log('sqlite_query   ->', JSON.stringify(rows));
  const total = await tools.query({ sql: 'SELECT SUM(amount) AS total FROM payments' });
  console.log('sqlite_query   ->', JSON.stringify(total));

  console.log('\nreceipts:');
  for (const r of signer.receipts()) {
    console.log(`  seq ${r.seq}  ${r.toolName.padEnd(14)} input ${r.inputHash.slice(0, 16)}...  output ${r.outputHash.slice(0, 16)}...`);
  }

  const result = await verifyChain(signer.receipts(), await signer.publicKeyJwk());
  console.log(`\nverify: valid=${result.valid} verified=${result.verified}/${result.total}`);
  for (const s of result.steps) console.log(`  step ${s.step}  ${s.status}  ${s.toolName}  ${s.reason}`);
  console.log(`head: ${result.head}`);
  console.log('\nnote: the rows are hashed into outputHash, never stored in the receipt');

  db.close();
  await rm(dir, { recursive: true, force: true });
  process.exitCode = result.valid ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
