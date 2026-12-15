/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — anchoring and key-rotation test.
 *
 * Proves three things end to end:
 *   1. a chain head can be pinned outside the chain (append-only witness file,
 *      and a live RFC 3161 timestamp authority);
 *   2. a key rotation signed by the outgoing key keeps one chain intact;
 *   3. an unsigned key change, a forged rotation certificate and a tampered
 *      post-rotation receipt are all rejected.
 *
 *   node tests/e2e-anchor-rotation.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createReceiptSigner, generateAgentKeys, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { createFileAnchor, createRfc3161Anchor } from '../packages/core/anchor.mjs';
import {
  createRotatedSigner, createRotationCertificate, verifyChainWithRotation,
  verifyRotationCertificate,
} from '../packages/core/rotation.mjs';

const AGENT = 'agent:rotation-test';

async function signerFor(agentId = AGENT, head, seq) {
  const { privateKey, publicKey } = await generateAgentKeys();
  const signer = await createReceiptSigner({ agentId, privateKey, publicKey, head, seq });
  return { signer, privateKey, publicKey };
}

async function runSteps(signer, toolName, payloads) {
  const tool = wrapTool(toolName, async (input) => ({ echoed: input }), signer);
  for (const p of payloads) await tool(p);
  return signer.receipts();
}

test('file anchor: appends the head outside the chain and verifies it', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'aep-anchor-'));
  const witness = path.join(dir, 'witness.log');
  const { signer } = await signerFor();
  await runSteps(signer, 'read_file', [{ path: '/etc/hosts' }]);
  const head = signer.head();

  const anchor = createFileAnchor({ path: witness, label: AGENT });
  const ref = await anchor.anchor(head, { note: 'first pin' });

  assert.equal(ref.kind, 'file');
  assert.equal(ref.head, head);
  const line = (await readFile(witness, 'utf8')).trim();
  assert.ok(line.includes(head), 'witness line contains the head');
  assert.ok(line.includes(AGENT), 'witness line carries the label');

  const ok = await anchor.verify(ref, head);
  assert.equal(ok.ok, true);
  const mismatch = await anchor.verify(ref, 'f'.repeat(64));
  assert.equal(mismatch.ok, false, 'a different head does not match the pinned one');
});

test('file anchor: refuses a malformed head', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'aep-anchor-bad-'));
  const anchor = createFileAnchor({ path: path.join(dir, 'witness.log') });
  await assert.rejects(() => anchor.anchor('not-a-hash'), /64-character lowercase hex/);
});

test('rotation: outgoing key signs the hand-off and the chain stays unbroken', async () => {
  const { signer: oldSigner } = await signerFor();
  await runSteps(oldSigner, 'read_ledger_balance', [{ account: 'ops-main' }, { account: 'ops-reserve' }]);
  const headBefore = oldSigner.head();
  assert.equal(oldSigner.chain.seq, 2);

  const fresh = await generateAgentKeys();
  const cert = await createRotationCertificate({
    oldSigner, newPublicKey: fresh.publicKey, reason: 'scheduled 90-day rotation',
  });
  assert.equal(cert.type, 'AEP-ROTATION/0.1');
  assert.equal(cert.prevReceiptHash, headBefore);
  assert.equal(cert.prevSeq, 2);
  assert.equal(await verifyRotationCertificate(cert), true);

  const newSigner = await createRotatedSigner({
    certificate: cert, privateKey: fresh.privateKey, publicKey: fresh.publicKey,
  });
  assert.equal(newSigner.head(), headBefore, 'new key continues from the same head');
  assert.equal(newSigner.chain.seq, 2);
  await runSteps(newSigner, 'execute_payment', [{ amount: 10, currency: 'EUR' }, { amount: 20, currency: 'EUR' }]);

  const receipts = [...oldSigner.receipts(), ...newSigner.receipts()];
  const result = await verifyChainWithRotation(receipts, cert.oldPublicKeyJwk, [cert]);
  assert.equal(result.valid, true);
  assert.equal(result.verified, 4);
  assert.equal(result.total, 4);
  assert.equal(result.rotations.length, 1);
  assert.equal(result.rotations[0].afterStep, 2);
  assert.equal(result.head, newSigner.head());
});

test('rotation: a tampered post-rotation receipt is caught at its exact step', async () => {
  const { signer: oldSigner } = await signerFor();
  await runSteps(oldSigner, 'read_ledger_balance', [{ account: 'ops-main' }]);
  const fresh = await generateAgentKeys();
  const cert = await createRotationCertificate({ oldSigner, newPublicKey: fresh.publicKey });
  const newSigner = await createRotatedSigner({ certificate: cert, privateKey: fresh.privateKey, publicKey: fresh.publicKey });
  await runSteps(newSigner, 'execute_payment', [{ amount: 10 }, { amount: 20 }]);

  const receipts = [...oldSigner.receipts(), ...newSigner.receipts()];
  const clean = await verifyChainWithRotation(receipts, cert.oldPublicKeyJwk, [cert]);
  assert.equal(clean.valid, true);

  const tampered = JSON.parse(JSON.stringify(receipts));
  tampered[2].outputHash = tampered[2].outputHash.replace(/^./, (c) => (c === 'a' ? 'b' : 'a'));
  const result = await verifyChainWithRotation(tampered, cert.oldPublicKeyJwk, [cert]);
  assert.equal(result.valid, false);
  assert.equal(result.tamperedAt, 3);
  assert.match(result.steps.at(-1).reason, /unsigned key change or altered receipt/);
});

test('rotation: a key change with no certificate is rejected', async () => {
  const { signer: oldSigner } = await signerFor();
  await runSteps(oldSigner, 'read_ledger_balance', [{ account: 'ops-main' }]);
  const fresh = await generateAgentKeys();
  const cert = await createRotationCertificate({ oldSigner, newPublicKey: fresh.publicKey });
  const newSigner = await createRotatedSigner({ certificate: cert, privateKey: fresh.privateKey, publicKey: fresh.publicKey });
  await runSteps(newSigner, 'execute_payment', [{ amount: 10 }]);

  const receipts = [...oldSigner.receipts(), ...newSigner.receipts()];
  const result = await verifyChainWithRotation(receipts, cert.oldPublicKeyJwk, []);
  assert.equal(result.valid, false);
  assert.equal(result.tamperedAt, 2);
});

test('rotation: a forged certificate cannot authorise a hand-off', async () => {
  const { signer: oldSigner } = await signerFor();
  await runSteps(oldSigner, 'read_ledger_balance', [{ account: 'ops-main' }]);
  const attacker = await signerFor(AGENT, oldSigner.head(), oldSigner.chain.seq);
  const victim = await generateAgentKeys();
  const forged = await createRotationCertificate({ oldSigner: attacker.signer, newPublicKey: victim.publicKey, reason: 'forged' });
  forged.oldPublicKeyJwk = await oldSigner.publicKeyJwk();

  assert.equal(await verifyRotationCertificate(forged), false, 'certificate body no longer matches its signature');

  const victimSigner = await createRotatedSigner({ certificate: forged, privateKey: victim.privateKey, publicKey: victim.publicKey }).catch((e) => e);
  assert.ok(victimSigner instanceof Error, 'forged certificate is refused at signer creation');
  assert.match(victimSigner.message, /signature is invalid/);
});

test('rfc3161 anchor: live timestamp authority (skipped when offline)', async (t) => {
  const { signer } = await signerFor();
  await runSteps(signer, 'read_file', [{ path: '/etc/hosts' }]);
  const anchor = createRfc3161Anchor({ url: 'https://freetsa.org/tsr' });
  let ref;
  try {
    ref = await anchor.anchor(signer.head());
  } catch (err) {
    t.skip(`no network to freetsa.org: ${err.message}`);
    return;
  }
  assert.equal(ref.kind, 'rfc3161');
  assert.equal(ref.granted, true, 'TSA granted the timestamp');
  assert.ok(ref.tokenBytes > 200, `token has real bytes (${ref.tokenBytes})`);
  assert.ok(ref.token.length > 0, 'token is recorded for later offline checking');
  const check = await anchor.verify(ref, signer.head());
  assert.equal(check.ok, true);
  assert.equal(check.tokenVerified, false, 'v0.1 records the token but does not verify the CMS signature inside it');
});
