/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — end-to-end audit test.
 * Generates a non-extractable P-256 key, runs a 4-step agent through wrapTool,
 * verifies the chain (4/4 VALID), then tampers with one character in step 2
 * and proves the verifier rejects the chain at that exact position.
 *
 *   node tests/e2e-audit.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  GENESIS, canonical, createReceiptSigner, exportPublicKeyJwk,
  generateAgentKeys, receiptHash, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { verifyChain } from '../packages/verifier/verify-cli.mjs';

const run = promisify(execFile);
const ROOT = new URL('..', import.meta.url).pathname;
const CLI = path.join(ROOT, 'packages/verifier/verify-cli.mjs');

/* ------------------------- the demo agent ------------------------- */

const SECRET_EMAIL_BODY = 'Wire 48,500 EUR to the supplier today. IBAN DE00 9999 1111 2222 3333 44.';

const demoAgent = {
  read_ledger_balance: async ({ account }) => ({ account, balance: 128_450.75, currency: 'EUR' }),
  draft_supplier_email: async ({ to, subject, body }) => ({ draftId: 'draft_7f21', to, subject, bytes: body.length }),
  execute_payment: async ({ amount, currency, iban }) => ({ txId: 'tx_9c14ab', amount, currency, iban, status: 'settled' }),
  write_audit_note: async ({ txId, note }) => ({ noteId: 'note_31b0', txId, chars: note.length }),
};

const STEPS = [
  ['read_ledger_balance', [{ account: 'ops-main' }]],
  ['draft_supplier_email', [{ to: 'supplier@example.com', subject: 'Payment confirmation', body: SECRET_EMAIL_BODY }]],
  ['execute_payment', [{ amount: 48_500, currency: 'EUR', iban: 'DE00999911112222333344' }]],
  ['write_audit_note', [{ txId: 'tx_9c14ab', note: 'Paid per contract PO-2291.' }]],
];

async function buildChain() {
  const { privateKey, publicKey } = await generateAgentKeys();
  const signer = await createReceiptSigner({ agentId: 'agent:ops-desk-01', privateKey, publicKey });
  const tools = Object.fromEntries(Object.entries(demoAgent).map(([name, fn]) => [name, wrapTool(name, fn, signer)]));
  const results = [];
  for (const [name, args] of STEPS) results.push(await tools[name](...args));
  return { privateKey, publicKey, signer, receipts: signer.receipts(), results };
}

/* ---------------------------- the tests ---------------------------- */

test('keys are ECDSA P-256 and the private key cannot be extracted', async () => {
  const { privateKey, publicKey } = await generateAgentKeys();
  assert.equal(privateKey.type, 'private');
  assert.equal(privateKey.extractable, false, 'private key must be non-extractable');
  assert.equal(privateKey.algorithm.namedCurve, 'P-256');
  assert.equal(publicKey.extractable, true);
  const jwk = await exportPublicKeyJwk(publicKey);
  assert.equal(jwk.kty, 'EC');
  assert.equal(jwk.crv, 'P-256');
  assert.equal(jwk.d, undefined, 'public JWK must not carry private material');
});

test('four wrapped steps produce a linked, signed receipt chain', async () => {
  const { signer, receipts, results } = await buildChain();
  assert.equal(receipts.length, 4);
  assert.equal(results.length, 4);
  assert.equal(receipts[0].prevReceiptHash, GENESIS, 'first receipt chains to GENESIS');

  for (let i = 1; i < receipts.length; i += 1) {
    assert.equal(receipts[i].seq, i + 1);
    assert.equal(receipts[i].prevReceiptHash, await receiptHash(receipts[i - 1]),
      `receipt ${i + 1} must chain to receipt ${i}`);
  }
  assert.equal(signer.head(), await receiptHash(receipts[3]), 'chain head is the last receipt hash');

  for (const receipt of receipts) {
    assert.match(receipt.inputHash, /^[0-9a-f]{64}$/);
    assert.match(receipt.outputHash, /^[0-9a-f]{64}$/);
    assert.match(receipt.signature, /^[A-Za-z0-9_-]{80,90}$/, 'raw r||s ECDSA signature, base64url');
    assert.ok(receipt.compactProof.length > 20);
  }
});

test('receipts carry hashes only — no payload ever leaves the tool call', async () => {
  const { receipts } = await buildChain();
  const serialized = JSON.stringify(receipts);
  for (const secret of [SECRET_EMAIL_BODY, 'supplier@example.com', 'DE00999911112222333344', 'tx_9c14ab']) {
    assert.equal(serialized.includes(secret), false, `receipt leaked ${secret}`);
  }
});

test('verifier accepts the untouched chain: VALID 4/4', async () => {
  const { publicKey, receipts } = await buildChain();
  const result = await verifyChain(receipts, publicKey);
  assert.equal(result.valid, true);
  assert.equal(result.verified, 4);
  assert.equal(result.total, 4);
  assert.equal(result.tamperedAt, null);
  assert.deepEqual(result.steps.map((s) => s.status), ['VALID', 'VALID', 'VALID', 'VALID']);
});

test('one changed character in step 2 outputHash is rejected at step 2', async () => {
  const { publicKey, receipts } = await buildChain();
  const tampered = structuredClone(receipts);
  const original = tampered[1].outputHash;
  const flipped = (original.at(-1) === 'a' ? 'b' : 'a');
  tampered[1].outputHash = original.slice(0, -1) + flipped;
  assert.equal(tampered[1].outputHash.length, original.length);
  assert.notEqual(tampered[1].outputHash, original);

  const result = await verifyChain(tampered, publicKey);
  assert.equal(result.valid, false);
  assert.equal(result.tamperedAt, 2);
  assert.equal(result.verified, 1, 'verification stops at the first broken receipt');
  assert.equal(result.steps.at(-1).status, 'TAMPER DETECTED');
  assert.match(result.steps.at(-1).reason, /signature does not match/);
});

test('the CLI reports VALID 4/4 and TAMPER DETECTED at step 2 in a real terminal run', async () => {
  const { publicKey, receipts } = await buildChain();
  const dir = await mkdtemp(path.join(tmpdir(), 'aep-e2e-'));
  const publicKeyJwk = await exportPublicKeyJwk(publicKey);

  const goodFile = path.join(dir, 'chain-valid.json');
  await writeFile(goodFile, JSON.stringify({ aep: 'AEP/0.1', publicKey: publicKeyJwk, receipts }, null, 2));

  const good = await run(process.execPath, [CLI, goodFile], { cwd: ROOT }).catch((e) => e);
  assert.equal(good.code ?? 0, 0, 'valid chain must exit 0');
  assert.match(good.stdout, /RESULT: VALID — 4\/4 verified/);

  const tampered = structuredClone(receipts);
  tampered[1].outputHash = tampered[1].outputHash.slice(0, -1) + (tampered[1].outputHash.at(-1) === 'a' ? 'b' : 'a');
  const badFile = path.join(dir, 'chain-tampered.json');
  await writeFile(badFile, JSON.stringify({ aep: 'AEP/0.1', publicKey: publicKeyJwk, receipts: tampered }, null, 2));

  const bad = await run(process.execPath, [CLI, badFile], { cwd: ROOT }).catch((e) => e);
  assert.equal(bad.code, 1, 'tampered chain must exit 1');
  assert.match(bad.stdout, /TAMPER DETECTED at step 2/);

  console.log('\n--- terminal output: untouched chain ---');
  console.log(good.stdout.trimEnd());
  console.log('\n--- terminal output: one character changed in step 2 ---');
  console.log(bad.stdout.trimEnd());
});

test('a reordered or removed receipt is also rejected', async () => {
  const { publicKey, receipts } = await buildChain();
  const withoutStep3 = [receipts[0], receipts[1], receipts[3]];
  const result = await verifyChain(withoutStep3, publicKey);
  assert.equal(result.valid, false);
  assert.equal(result.tamperedAt, 3, 'the gap shows up where the sequence breaks');
});

test('a foreign key cannot verify someone else\'s chain', async () => {
  const { receipts } = await buildChain();
  const { publicKey: otherKey } = await generateAgentKeys();
  const result = await verifyChain(receipts, otherKey);
  assert.equal(result.valid, false);
  assert.equal(result.tamperedAt, 1);
});

test('canonical form is stable across key order', () => {
  const a = { b: 2, a: [1, { d: 4, c: 3 }] };
  const b = { a: [1, { c: 3, d: 4 }], b: 2 };
  assert.equal(canonical(a), canonical(b));
  assert.equal(canonical(a), '{"a":[1,{"c":3,"d":4}],"b":2}');
});

test('a truncated tail is invisible until the head is anchored', async () => {
  const { publicKey, receipts } = await buildChain();
  const full = await verifyChain(receipts, publicKey);
  assert.equal(full.valid, true);

  const truncated = receipts.slice(0, 3);
  const bare = await verifyChain(truncated, publicKey);
  assert.equal(bare.valid, true, 'a bare chain cannot see a missing tail - that is the documented limit');

  const dir = await mkdtemp(path.join(tmpdir(), 'aep-anchor-'));
  const publicKeyJwk = await exportPublicKeyJwk(publicKey);
  const file = path.join(dir, 'chain-truncated.json');
  await writeFile(file, JSON.stringify({ aep: 'AEP/0.1', publicKey: publicKeyJwk, receipts: truncated }, null, 2));

  const anchored = await run(process.execPath, [CLI, file, '--expect-head', full.head], { cwd: ROOT })
    .catch((e) => e);
  assert.equal(anchored.code, 1, 'anchored truncation must exit 1');
  assert.match(anchored.stdout, /chain truncated or extended/);
});
