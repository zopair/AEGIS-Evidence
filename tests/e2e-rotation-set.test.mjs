/*!
 * AEGIS-Evidence — rotation across chain files, end to end.
 * Drives the real CLIs, then verifies the result with the exported verifier.
 * No network, no dependencies.
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { verifyChainSet } from '../packages/verifier/verify-cli.mjs';
import { loadAllChains } from '../packages/core/chaindir.mjs';
import { verifyRotationCertificate } from '../packages/core/rotation.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SIGN = join(ROOT, 'bin/aegis-sign.mjs');
const ROTATE = join(ROOT, 'bin/aegis-rotate.mjs');
const VERIFY = join(ROOT, 'packages/verifier/verify-cli.mjs');

const run = (script, args) => execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' });

async function freshChain() {
  const dir = await mkdtemp(join(tmpdir(), 'aep-rot-'));
  run(SIGN, ['init', '--dir', dir, '--agent', 'rot-test-agent']);
  run(SIGN, ['step', '--dir', dir, '--tool', 'read_invoice', '--input', '{"id":"INV-1"}', '--output', '{"total":1200}']);
  run(SIGN, ['step', '--dir', dir, '--tool', 'execute_payment', '--input', '{"amount":1200}', '--output', '{"status":"sent"}']);
  return dir;
}

test('rotation appends a boundary receipt, hands over the head and starts a new chain', async () => {
  const dir = await freshChain();
  try {
    const summary = JSON.parse(run(ROTATE, ['rotate', '--dir', dir, '--reason', '90-day rotation', '--json']));
    assert.equal(summary.fromSeq, 3);
    assert.match(summary.certificateHash, /^[0-9a-f]{64}$/);

    const { chains, certificates } = await loadAllChains(dir);
    assert.equal(chains.length, 2);
    assert.equal(certificates.length, 1);
    assert.equal(chains[0].chain.receipts.length, 3);
    assert.equal(chains[0].chain.receipts[2].toolName, 'aegis_key_rotation');
    assert.equal(chains[1].chain.receipts.length, 0);
    assert.equal(chains[1].chain.startSeq, 3);
    assert.equal(certificates[0].prevSeq, 3);
    assert.equal(certificates[0].prevReceiptHash, chains[1].chain.startHead);
    assert.equal(certificates[0].reason, '90-day rotation');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('receipts signed after a rotation continue the sequence and verify with the old ones', async () => {
  const dir = await freshChain();
  try {
    run(ROTATE, ['rotate', '--dir', dir, '--reason', '90-day rotation']);
    run(SIGN, ['step', '--dir', dir, '--tool', 'send_receipt', '--input', '{"to":"ap@acme.test"}', '--output', '{"messageId":"m-9"}']);
    run(SIGN, ['step', '--dir', dir, '--tool', 'archive_invoice', '--input', '{"id":"INV-1"}', '--output', '{"ok":true}']);

    const { chains, certificates } = await loadAllChains(dir);
    const result = await verifyChainSet(chains, certificates);
    assert.equal(result.valid, true);
    assert.equal(result.total, 5);
    assert.equal(result.verified, 5);
    assert.equal(result.rotations.length, 1);
    assert.equal(result.rotations[0].afterStep, 3);
    assert.equal(result.segments[1].fromStep, 4);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a second rotation adds a third chain file and still verifies', async () => {
  const dir = await freshChain();
  try {
    run(ROTATE, ['rotate', '--dir', dir, '--reason', 'first']);
    run(SIGN, ['step', '--dir', dir, '--tool', 'send_receipt', '--input', '{"to":"a@b.test"}', '--output', '{"id":"m1"}']);
    run(ROTATE, ['rotate', '--dir', dir, '--reason', 'second']);
    run(SIGN, ['step', '--dir', dir, '--tool', 'close_period', '--input', '{"period":"2026-12"}', '--output', '{"closed":true}']);

    const { chains, certificates } = await loadAllChains(dir);
    assert.equal(chains.length, 3);
    assert.equal(certificates.length, 2);
    const result = await verifyChainSet(chains, certificates);
    assert.equal(result.valid, true);
    assert.equal(result.total, 6);
    assert.equal(result.rotations.length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('editing a receipt after a rotation is caught at that step', async () => {
  const dir = await freshChain();
  try {
    run(ROTATE, ['rotate', '--dir', dir, '--reason', '90-day rotation']);
    run(SIGN, ['step', '--dir', dir, '--tool', 'send_receipt', '--input', '{"to":"a@b.test"}', '--output', '{"id":"m1"}']);
    const path = join(dir, 'chain-001.json');
    const chain = JSON.parse(await readFile(path, 'utf8'));
    chain.receipts[0].outputHash = '0'.repeat(64);
    await writeFile(path, JSON.stringify(chain, null, 2), 'utf8');

    const { chains, certificates } = await loadAllChains(dir);
    const result = await verifyChainSet(chains, certificates);
    assert.equal(result.valid, false);
    assert.equal(result.tamperedAt, 4);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('editing the rotation certificate breaks the key hand-off', async () => {
  const dir = await freshChain();
  try {
    run(ROTATE, ['rotate', '--dir', dir, '--reason', '90-day rotation']);
    run(SIGN, ['step', '--dir', dir, '--tool', 'send_receipt', '--input', '{"to":"a@b.test"}', '--output', '{"id":"m1"}']);
    const path = join(dir, 'rotations.json');
    const certs = JSON.parse(await readFile(path, 'utf8'));
    certs[0].reason = 'changed after signing';
    await writeFile(path, JSON.stringify(certs, null, 2), 'utf8');

    assert.equal(await verifyRotationCertificate(certs[0]), false);
    const { chains } = await loadAllChains(dir);
    const result = await verifyChainSet(chains, certs);
    assert.equal(result.valid, false);
    assert.equal(result.tamperedAt, 4);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('rotation refuses to run when the key file does not match the chain', async () => {
  const dir = await freshChain();
  const other = await mkdtemp(join(tmpdir(), 'aep-other-'));
  try {
    run(SIGN, ['init', '--dir', other, '--agent', 'other-agent']);
    await writeFile(join(dir, 'agent-key.jwk'), await readFile(join(other, 'agent-key.jwk')), 'utf8');
    assert.throws(() => run(ROTATE, ['rotate', '--dir', dir, '--reason', 'should not happen']),
      /does not match the active chain/);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(other, { recursive: true, force: true });
  }
});

test('the CLI verifies a chain set from a directory and exits 1 on tamper', async () => {
  const dir = await freshChain();
  try {
    run(ROTATE, ['rotate', '--dir', dir, '--reason', '90-day rotation']);
    const ok = run(VERIFY, ['--dir', dir, '--quiet']);
    assert.match(ok, /^VALID 3\/3/);

    const path = join(dir, 'chain.json');
    const chain = JSON.parse(await readFile(path, 'utf8'));
    chain.receipts[0].inputHash = '1'.repeat(64);
    await writeFile(path, JSON.stringify(chain, null, 2), 'utf8');
    assert.throws(() => run(VERIFY, ['--dir', dir, '--quiet']), (err) => err.status === 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
