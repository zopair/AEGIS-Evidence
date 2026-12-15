#!/usr/bin/env node
/*!
 * Drop-in AEP receipts for an MCP filesystem server.
 *
 * Wraps the usual filesystem tools (read_file, write_file, list_directory) so every
 * call emits a signed receipt chained to the previous one. The receipt records the
 * path and the SHA-256 of what was read or written; file contents never enter it.
 *
 *   node integrations/mcp-filesystem-audit.mjs          # real run against a temp directory
 *
 * In your own server:
 *
 *   const { tools } = aepFilesystemTools(signer, { root: '/srv/workspace' });
 *   server.tool('read_file', tools.read_file);
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createReceiptSigner, generateAgentKeys, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { verifyChain } from '../packages/verifier/verify-cli.mjs';

/** Refuse to touch anything outside the configured root. */
function resolveInside(root, target) {
  const resolved = path.resolve(root, target);
  const rel = path.relative(root, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`path escapes the sandbox root: ${target}`);
  }
  return resolved;
}

export function aepFilesystemTools(signer, { root }) {
  if (!root) throw new TypeError('aepFilesystemTools: root is required');

  const readFileTool = wrapTool('read_file', async ({ path: p }) => {
    const abs = resolveInside(root, p);
    const content = await readFile(abs, 'utf8');
    return { path: p, bytes: Buffer.byteLength(content), content };
  }, signer);

  const writeFileTool = wrapTool('write_file', async ({ path: p, content }) => {
    const abs = resolveInside(root, p);
    await writeFile(abs, content, 'utf8');
    return { path: p, bytes: Buffer.byteLength(content), written: true };
  }, signer);

  const listDirectoryTool = wrapTool('list_directory', async ({ path: p = '.' }) => {
    const abs = resolveInside(root, p);
    const entries = await readdir(abs, { withFileTypes: true });
    return { path: p, entries: entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort() };
  }, signer);

  return {
    tools: { read_file: readFileTool, write_file: writeFileTool, list_directory: listDirectoryTool },
  };
}

async function main() {
  const root = await mkdtemp(path.join(tmpdir(), 'aep-fs-audit-'));
  const { privateKey, publicKey } = await generateAgentKeys();
  const signer = await createReceiptSigner({ agentId: 'agent:fs-audit', privateKey, publicKey });
  const { tools } = aepFilesystemTools(signer, { root });

  console.log(`root: ${root}\n`);

  const wrote = await tools.write_file({ path: 'report.txt', content: 'settled 250 EUR to ACME\n' });
  console.log('write_file ->', JSON.stringify(wrote));
  const read = await tools.read_file({ path: 'report.txt' });
  console.log('read_file  ->', JSON.stringify({ ...read, content: '<redacted in log>' }));
  const listed = await tools.list_directory({ path: '.' });
  console.log('list_dir   ->', JSON.stringify(listed));

  console.log('\nreceipts:');
  for (const r of signer.receipts()) {
    console.log(`  seq ${r.seq}  ${r.toolName.padEnd(15)} input ${r.inputHash.slice(0, 16)}...  output ${r.outputHash.slice(0, 16)}...  prev ${r.prevReceiptHash === 'GENESIS' ? 'GENESIS' : r.prevReceiptHash.slice(0, 16) + '...'}`);
  }

  const result = await verifyChain(signer.receipts(), await signer.publicKeyJwk());
  console.log(`\nverify: valid=${result.valid} verified=${result.verified}/${result.total}`);
  for (const s of result.steps) console.log(`  step ${s.step}  ${s.status}  ${s.toolName}  ${s.reason}`);
  console.log(`head: ${result.head}`);
  console.log(`\nreceipt size: ${JSON.stringify(signer.receipts()).length} bytes for ${signer.receipts().length} calls, no file contents inside`);

  await rm(root, { recursive: true, force: true });
  process.exitCode = result.valid ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
