#!/usr/bin/env node
/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — file-level key rotation.
 *
 * A rotation here is three things, all of them checkable afterwards:
 *   1. a rotation receipt, signed by the OLD key, appended to the end of the old
 *      chain, whose output hash covers the new key's thumbprint and the reason;
 *   2. a rotation certificate, also signed by the old key, pinning the exact head
 *      and sequence number it hands over and naming the incoming public key;
 *   3. a new chain file that starts at that head and sequence number under the new
 *      key, so the two chains verify together as one continuous sequence.
 *
 * The chain directory keeps a manifest, so signing and verification always know
 * which file is current and which certificates bridge which boundary.
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { readFile, writeFile, mkdir, rename, chmod, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  canonical, createReceiptSigner, exportPublicKeyJwk, sha256Hex, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { createRotationCertificate, rotationHash, verifyRotationCertificate } from '../packages/core/rotation.mjs';
import { chainPosition, loadChainSet, writeJsonAtomic } from '../packages/core/chaindir.mjs';

const TE = new TextEncoder();
const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const short = (h, n = 12) => (h ? `${String(h).slice(0, n)}…` : '—');

async function readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }

const thumbprint = (jwk) => sha256Hex(TE.encode(canonical({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })));

const HELP = `AEGIS-Evidence · AEP v0.1 key rotation

  node bin/aegis-rotate.mjs rotate --dir <chain-dir> --reason "<why>" [--json]
  node bin/aegis-rotate.mjs status --dir <chain-dir> [--json]
  node bin/aegis-rotate.mjs check  --dir <chain-dir> [--json]

  rotate   generates a new ECDSA P-256 key, appends a rotation receipt signed by the
           outgoing key, writes a rotation certificate, and starts the next chain file
  status   shows the active chain, its head, and every rotation so far
  check    re-verifies every rotation certificate against the key that signed it

  Exit 0 = ok · exit 1 = a certificate does not verify · exit 2 = usage or read error`;

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i += 1; }
    } else out._.push(a);
  }
  return out;
}

async function rotate(args) {
  const dir = args.dir || './aegis-evidence';
  const reason = typeof args.reason === 'string' ? args.reason : null;
  if (!reason) { console.error('rotate: --reason "<why>" is required'); return 2; }

  let set;
  try { set = await loadChainSet(dir); } catch (err) {
    console.error(`cannot read a chain in ${dir}: ${err.message}`); return 2;
  }
  const { manifest, activeName, chain } = set;
  if (!chain.publicKey) { console.error('rotate: the active chain has no publicKey to hand off from'); return 2; }

  let privateJwk;
  try { privateJwk = await readJson(join(dir, 'agent-key.jwk')); } catch (err) {
    console.error(`cannot read the signing key: ${err.message}`); return 2;
  }
  const oldPrivateKey = await crypto.subtle.importKey('jwk', privateJwk, ALG, false, ['sign']);
  const oldPublicKey = await crypto.subtle.importKey('jwk', chain.publicKey, ALG, true, ['verify']);
  // the key file's own thumbprint, taken from its x/y, so a swapped key file is caught
  const keyThumb = await thumbprint(privateJwk);
  const chainThumb = await thumbprint(chain.publicKey);
  if (keyThumb !== chainThumb) {
    console.error(`rotate: agent-key.jwk (${short(keyThumb, 16)}) does not match the active chain's key (${short(chainThumb, 16)})`);
    return 2;
  }

  const position = await chainPosition(chain);
  if (position.head === 'GENESIS') {
    console.error('rotate: sign at least one step before rotating, so the hand-off pins real history');
    return 2;
  }

  const oldSigner = await createReceiptSigner({
    agentId: chain.agentId, privateKey: oldPrivateKey, publicKey: oldPublicKey,
    head: position.head, seq: position.seq,
  });

  const nextPair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const nextPrivateJwk = await crypto.subtle.exportKey('jwk', nextPair.privateKey);
  const nextPublicJwk = await exportPublicKeyJwk(nextPair.publicKey);
  const nextThumb = await thumbprint(nextPublicJwk);

  // 1. the rotation receipt: the boundary lives inside the chain, signed by the old key
  const rotationStep = wrapTool('aegis_key_rotation', async () => ({
    newPublicKeyThumbprint: nextThumb,
    reason: String(reason),
  }), oldSigner);
  await rotationStep({ reason: String(reason) });
  const rotationReceipt = oldSigner.receipts().pop();

  // 2. the certificate: signed by the old key, pins the head and sequence number it hands over
  const certificate = await createRotationCertificate({
    oldSigner, newPublicKey: nextPair.publicKey, reason: String(reason),
  });
  const certHash = await rotationHash(certificate);

  // 3. the next chain file starts where the old one stopped, under the new key
  const manifestData = manifest || { aep: 'AEP/0.1', agentId: chain.agentId, chains: ['chain.json'], rotations: [] };
  const nextName = `chain-${String(manifestData.chains.length).padStart(3, '0')}.json`;
  const nextChain = {
    aep: 'AEP/0.1',
    agentId: chain.agentId,
    exportedAt: new Date().toISOString(),
    publicKey: nextPublicJwk,
    startHead: certificate.prevReceiptHash,
    startSeq: certificate.prevSeq,
    rotatedFrom: { certificate: certHash, thumbprint: chainThumb, head: certificate.prevReceiptHash, seq: certificate.prevSeq },
    receipts: [],
  };

  let rotations = [];
  try { rotations = await readJson(join(dir, 'rotations.json')); } catch { rotations = []; }
  if (rotations.some((c) => c.prevReceiptHash === certificate.prevReceiptHash && c.prevSeq === certificate.prevSeq)) {
    console.error('rotate: a certificate for this exact head already exists; nothing changed');
    return 2;
  }

  await mkdir(join(dir, 'archive'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const archivedKey = `archive/agent-key-${chainThumb.slice(0, 8)}-${stamp}.jwk`;
  await copyFile(join(dir, 'agent-key.jwk'), join(dir, archivedKey));
  await chmod(join(dir, archivedKey), 0o600);

  // nothing on disk changes until every piece above has been computed
  const receipts = Array.isArray(chain.receipts) ? chain.receipts : [];
  receipts.push(rotationReceipt);
  chain.receipts = receipts;
  await writeJsonAtomic(join(dir, activeName), chain);
  await writeJsonAtomic(join(dir, nextName), nextChain);
  rotations.push(certificate);
  await writeJsonAtomic(join(dir, 'rotations.json'), rotations);
  manifestData.chains.push(nextName);
  manifestData.rotations = ['rotations.json'];
  manifestData.agentId = chain.agentId;
  await writeJsonAtomic(join(dir, 'manifest.json'), manifestData);
  await writeFile(join(dir, 'agent-key.jwk'), `${JSON.stringify(nextPrivateJwk, null, 2)}\n`, 'utf8');
  await chmod(join(dir, 'agent-key.jwk'), 0o600);

  const summary = {
    rotatedAt: certificate.issuedAt, reason: certificate.reason,
    fromThumbprint: chainThumb, fromHead: certificate.prevReceiptHash, fromSeq: certificate.prevSeq,
    toThumbprint: nextThumb, rotationReceipt: rotationReceipt.receiptId,
    certificateHash: certHash, nextChain: nextName, archivedKey,
  };
  let log = '';
  try { log = await readFile(join(dir, 'rotation.log'), 'utf8'); } catch { log = ''; }
  await writeFile(join(dir, 'rotation.log'), `${log}${JSON.stringify(summary)}\n`, 'utf8');

  if (args.json === true) { console.log(JSON.stringify(summary, null, 2)); return 0; }
  console.log(`rotated agent ${chain.agentId} after ${certificate.prevSeq} receipt(s)`);
  console.log(`  old key      ${short(chainThumb, 16)}`);
  console.log(`  new key      ${short(nextThumb, 16)}`);
  console.log(`  boundary     receipt ${rotationReceipt.receiptId} (toolName aegis_key_rotation)`);
  console.log(`  certificate  ${short(certHash, 16)} in rotations.json`);
  console.log(`  next chain   ${nextName} starts at seq ${certificate.prevSeq + 1} on head ${short(certificate.prevReceiptHash, 16)}`);
  console.log(`  archived key ${archivedKey} (retire it, do not reuse)`);
  console.log(`  verify both  node packages/verifier/verify-cli.mjs --dir ${dir}`);
  return 0;
}

async function status(args) {
  const dir = args.dir || './aegis-evidence';
  const { manifest, activeName, chain } = await loadChainSet(dir);
  const position = await chainPosition(chain);
  const out = {
    agentId: chain.agentId,
    chains: manifest ? manifest.chains : [activeName],
    active: activeName,
    receipts: position.seq,
    head: position.head,
    keyThumbprint: chain.publicKey ? await thumbprint(chain.publicKey) : null,
    rotations: manifest ? (manifest.rotations || []).length : 0,
  };
  if (args.json === true) { console.log(JSON.stringify(out, null, 2)); return 0; }
  console.log(`agent ${out.agentId} — ${out.receipts} receipt(s) across ${out.chains.length} chain file(s)`);
  console.log(`  active  ${activeName}`);
  console.log(`  key     ${short(out.keyThumbprint, 16)}`);
  console.log(`  head    ${short(out.head, 16)}`);
  if (out.rotations) console.log(`  see rotations.json for the hand-offs`);
  return 0;
}

async function check(args) {
  const dir = args.dir || './aegis-evidence';
  let rotations = [];
  try { rotations = await readJson(join(dir, 'rotations.json')); } catch { rotations = []; }
  if (!rotations.length) {
    if (args.json === true) { console.log(JSON.stringify({ certificates: 0, valid: true }, null, 2)); return 0; }
    console.log('no rotation certificates in this chain directory');
    return 0;
  }
  const results = [];
  for (const cert of rotations) {
    results.push({
      issuedAt: cert.issuedAt, reason: cert.reason,
      from: await thumbprint(cert.oldPublicKeyJwk), to: await thumbprint(cert.newPublicKeyJwk),
      valid: await verifyRotationCertificate(cert),
    });
  }
  const valid = results.every((r) => r.valid);
  if (args.json === true) { console.log(JSON.stringify({ certificates: results.length, valid, results }, null, 2)); return valid ? 0 : 1; }
  console.log(`rotation certificates in ${dir}`);
  for (const r of results) {
    console.log(`  ${r.valid ? 'VALID  ' : 'INVALID'} ${short(r.from, 12)} → ${short(r.to, 12)}  ${r.reason || '(no reason recorded)'}`);
  }
  console.log(`RESULT: ${valid ? 'all certificates verify' : 'at least one certificate does not verify'}`);
  return valid ? 0 : 1;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help === true || args.h === true) { console.log(HELP); return 0; }
  const command = args._[0];
  if (command === 'rotate') return rotate(args);
  if (command === 'status') return status(args);
  if (command === 'check') return check(args);
  console.error(HELP);
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(err?.message || String(err));
    process.exitCode = 2;
  });
}
