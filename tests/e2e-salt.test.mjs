/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — input-salt test.
 *
 * The input hash is an unkeyed SHA-256, so a low-entropy input (a boolean flag, an
 * amount paid to a known supplier) is recoverable by hashing guesses. A per-receipt
 * salt carried inside the signed body removes precomputation while keeping the
 * verifier offline. These tests prove the salt works, that it is optional, and that
 * stripping it is detected.
 *
 *   node tests/e2e-salt.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  canonical, createReceiptSigner, generateAgentKeys, sha256Hex, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { verifyChain } from '../packages/verifier/verify-cli.mjs';

async function signerFor({ saltInputs }) {
  const { privateKey, publicKey } = await generateAgentKeys();
  return createReceiptSigner({ agentId: 'agent:salt-test', privateKey, publicKey, saltInputs });
}

test('a salted receipt verifies and carries a 32-hex salt', async () => {
  const signer = await signerFor({ saltInputs: true });
  const approve = wrapTool('approve_payment', async (input) => ({ ok: true, id: input.id }), signer);
  await approve({ id: 'pmt_1', amount: 250 });
  await approve({ id: 'pmt_2', amount: 250 });

  const receipts = signer.receipts();
  for (const r of receipts) {
    assert.match(r.inputSalt, /^[0-9a-f]{32}$/);
  }
  assert.notEqual(receipts[0].inputSalt, receipts[1].inputSalt, 'salt is fresh per receipt');

  const result = await verifyChain(receipts, await signer.publicKeyJwk());
  assert.equal(result.valid, true);
  assert.equal(result.verified, 2);
});

test('an unsalted receipt still verifies, unchanged from before', async () => {
  const signer = await signerFor({ saltInputs: false });
  const tool = wrapTool('read_file', async (input) => ({ bytes: 12, path: input.path }), signer);
  await tool({ path: '/etc/hosts' });

  const [receipt] = signer.receipts();
  assert.equal(receipt.inputSalt, undefined);
  const result = await verifyChain(signer.receipts(), await signer.publicKeyJwk());
  assert.equal(result.valid, true);
  assert.equal(result.verified, 1);
});

test('stripping the salt from a salted receipt is detected', async () => {
  const signer = await signerFor({ saltInputs: true });
  const tool = wrapTool('approve_payment', async () => ({ ok: true }), signer);
  await tool({ id: 'pmt_1', amount: 250 });

  const stripped = JSON.parse(JSON.stringify(signer.receipts()));
  delete stripped[0].inputSalt;
  const result = await verifyChain(stripped, await signer.publicKeyJwk());
  assert.equal(result.valid, false);
  assert.equal(result.tamperedAt, 1);
  assert.match(result.steps[0].reason, /signature does not match the receipt body/);
});

test('the salt defeats a precomputed guess of a low-entropy input', async () => {
  const guess = { approve: true, amount: 250 };

  // Without a salt the hash of the guess is exactly the receipt's inputHash:
  // anyone holding the chain can confirm the guess offline.
  const plain = await signerFor({ saltInputs: false });
  const plainTool = wrapTool('approve_payment', async () => ({ ok: true }), plain);
  await plainTool(guess);
  const unsalted = plain.receipts()[0];
  assert.equal(unsalted.inputHash, await sha256Hex(guess), 'unsalted hash equals the guess hash');

  // With a salt it does not, and the salt in the receipt is what makes the
  // holder do fresh work per receipt instead of one precomputed table.
  const salted = await signerFor({ saltInputs: true });
  const saltedTool = wrapTool('approve_payment', async () => ({ ok: true }), salted);
  await saltedTool(guess);
  const receipt = salted.receipts()[0];
  assert.notEqual(receipt.inputHash, await sha256Hex(guess), 'salted hash is not the bare guess hash');
  assert.equal(
    receipt.inputHash,
    await sha256Hex({ inputSalt: receipt.inputSalt, input: guess }),
    'the holder can still confirm the guess, but only with the salt from that receipt',
  );
  assert.equal(canonical({ a: 1 }), canonical({ a: 1 }), 'canonical form is stable');
});
