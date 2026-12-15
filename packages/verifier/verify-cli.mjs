#!/usr/bin/env node
/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — standalone receipt-chain verifier.
 * Use it from the terminal, or import verifyChain() as a module.
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { readFile } from 'node:fs/promises';
import {
  AEP_VERSION, GENESIS, RECEIPT_FIELDS, canonical, sha256Hex,
  fromBase64Url, importPublicKeyJwk, unpackProof, receiptBody,
} from '../core/aegis-receipt.mjs';

const TE = new TextEncoder();
const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' };
const short = (h, n = 12) => (h ? `${String(h).slice(0, n)}…` : '—');

/** Canonical bytes of the fields a receipt was signed over. */
const bodyBytes = (receipt) => TE.encode(canonical(receiptBody(receipt)));

async function keyThumbprint(jwk) {
  const { crv, kty, x, y } = jwk ?? {};
  return sha256Hex(canonical({ crv, kty, x, y }));
}

async function signatureOk(key, bytes, signature) {
  try {
    return await crypto.subtle.verify(SIGN_ALG, key, fromBase64Url(signature), bytes);
  } catch {
    return false;
  }
}

/**
 * Verify a receipt chain, stopping at the first broken receipt and reporting its position.
 * @param {Array} receipts  receipts in chain order
 * @param {CryptoKey|object} publicKey  CryptoKey or JWK of the signing agent
 * @returns {Promise<{valid:boolean,verified:number,total:number,tamperedAt:number|null,
 *                    steps:Array,head:string|null,thumbprint:string|null}>}
 */
export async function verifyChain(receipts, publicKey) {
  if (!Array.isArray(receipts)) throw new TypeError('verifyChain: receipts must be an array');
  if (!publicKey) throw new TypeError('verifyChain: a public key (CryptoKey or JWK) is required');
  const isJwk = !publicKey.type;
  const key = isJwk ? await importPublicKeyJwk(publicKey) : publicKey;
  const thumbprint = isJwk ? await keyThumbprint(publicKey) : null;

  const steps = [];
  let expectedPrev = GENESIS;
  let head = null;

  for (let i = 0; i < receipts.length; i += 1) {
    const receipt = receipts[i];
    const step = i + 1;
    const reject = (reason) => {
      steps.push({
        step, status: 'TAMPER DETECTED', reason,
        receiptId: receipt?.receiptId ?? null, toolName: receipt?.toolName ?? null, hash: null,
      });
      return {
        valid: false, verified: steps.length - 1, total: receipts.length,
        tamperedAt: step, steps, head, thumbprint,
      };
    };

    const missing = RECEIPT_FIELDS.filter((f) => receipt?.[f] === undefined || receipt?.[f] === null);
    if (missing.length) return reject(`missing required field(s): ${missing.join(', ')}`);

    const wrongType = RECEIPT_FIELDS.filter((f) => (f === 'seq'
      ? typeof receipt[f] !== 'number'
      : typeof receipt[f] !== 'string'));
    if (wrongType.length) return reject(`wrong type for field(s): ${wrongType.join(', ')}`);
    if (receipt.seq !== step) return reject(`out-of-sequence receipt (seq ${receipt.seq} at position ${step})`);
    if (receipt.inputSalt !== undefined && receipt.inputSalt !== null
      && !/^[0-9a-f]{32}$/.test(String(receipt.inputSalt))) {
      return reject('malformed inputSalt (expected 32 lowercase hex characters)');
    }

    const bytes = bodyBytes(receipt);

    if (!(await signatureOk(key, bytes, receipt.signature))) {
      return reject('signature does not match the receipt body (fields changed after signing)');
    }

    if (typeof receipt.compactProof !== 'string') return reject('missing compactProof field');
    let unpacked = null;
    try { unpacked = await unpackProof(receipt.compactProof); } catch { unpacked = null; }
    if (unpacked !== canonical(receiptBody(receipt))) {
      return reject('compactProof does not match the receipt body');
    }

    if (receipt.prevReceiptHash !== expectedPrev) {
      return reject(`chain break: prevReceiptHash ${short(receipt.prevReceiptHash)} `
        + `does not match the previous receipt ${short(expectedPrev)}`);
    }

    head = await sha256Hex(bytes);
    expectedPrev = head;
    steps.push({
      step, status: 'VALID', reason: 'signature verified · chain link intact',
      receiptId: receipt.receiptId, toolName: receipt.toolName, hash: head,
    });
  }

  return {
    valid: steps.length > 0 && steps.every((s) => s.status === 'VALID'),
    verified: steps.length, total: receipts.length, tamperedAt: null, steps, head, thumbprint,
  };
}

/** Load a chain document: {aep, publicKey, receipts[]} or a bare receipts array. */
export async function loadChain(source) {
  const raw = source === '-' ? await readStdin() : await readFile(source, 'utf8');
  const doc = JSON.parse(raw);
  if (Array.isArray(doc)) return { receipts: doc, publicKey: null };
  const receipts = doc.receipts ?? doc.chain ?? [];
  const publicKey = doc.publicKey ?? doc.publicKeyJwk ?? null;
  return { receipts, publicKey, aep: doc.aep ?? null };
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

/* --------------------------------- CLI --------------------------------- */

const HELP = `AEGIS-Evidence · AEP v0.1 chain verifier

  node verify-cli.mjs <chain.json | -> [options]

  --key <file>       public key JWK file, when the chain document has none
  --expect-head <h>  anchored chain head; detects a truncated or extended tail
  --json         machine-readable result
  --quiet        one-line result only

  exit 0 = VALID · exit 1 = TAMPER DETECTED · exit 2 = usage or read error`;

async function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) { console.log(HELP); return 0; }
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const positional = args.filter((a) => !a.startsWith('--'));
  const keyIndex = args.indexOf('--key');
  const keyFile = keyIndex >= 0 ? args[keyIndex + 1] : null;
  const headIndex = args.indexOf('--expect-head');
  const expectHead = headIndex >= 0 ? String(args[headIndex + 1] || '').toLowerCase() : null;
  const target = positional.find((p) => p !== keyFile && p !== expectHead);

  if (!target) { console.error(HELP); return 2; }

  let chain;
  try {
    chain = await loadChain(target);
  } catch (err) {
    console.error(`cannot read chain: ${err.message}`);
    return 2;
  }

  let publicKey = chain.publicKey;
  if (keyFile) {
    try { publicKey = JSON.parse(await readFile(keyFile, 'utf8')); } catch (err) {
      console.error(`cannot read public key: ${err.message}`);
      return 2;
    }
  }
  if (!publicKey) { console.error('no public key: pass --key <jwk.json> or embed one in the chain document'); return 2; }
  if (publicKey.key) publicKey = publicKey.key;

  const result = await verifyChain(chain.receipts, publicKey);

  // Optional anchor: a bare chain cannot prove nothing was removed from its end.
  if (expectHead && result.valid && result.head !== expectHead) {
    result.valid = false;
    result.anchorMismatch = true;
    result.expectedHead = expectHead;
  }

  if (flags.has('--json')) {
    console.log(JSON.stringify({ aep: AEP_VERSION, ...result }, null, 2));
    return result.valid ? 0 : 1;
  }

  if (flags.has('--quiet')) {
    console.log(result.valid
      ? `VALID ${result.verified}/${result.total} verified`
      : result.anchorMismatch
        ? 'INVALID — chain truncated or extended: head does not match the anchored head'
        : `INVALID — TAMPER DETECTED at step ${result.tamperedAt}`);
    return result.valid ? 0 : 1;
  }

  const rule = '─'.repeat(76);
  console.log(`\nAEGIS-Evidence · AEP v0.1 · receipt chain verifier`);
  console.log(rule);
  console.log(`  source     : ${target}`);
  console.log(`  receipts   : ${result.total}`);
  console.log(`  signer key : ECDSA P-256 / SHA-256 · thumbprint ${short(result.thumbprint, 16)}`);
  console.log(rule);
  for (const step of result.steps) {
    const name = String(step.toolName ?? '—').padEnd(26).slice(0, 26);
    if (step.status === 'VALID') {
      console.log(`  step ${step.step}  VALID            ${name} ${short(step.hash, 16)}`);
    } else {
      console.log(`  step ${step.step}  TAMPER DETECTED  ${name} ${step.reason}`);
    }
  }
  console.log(rule);
  if (result.valid) {
    console.log(`RESULT: VALID — ${result.verified}/${result.total} verified · chain head ${short(result.head, 16)}`);
  } else if (result.anchorMismatch) {
    console.log(`RESULT: INVALID — chain truncated or extended: head ${short(result.head, 16)} does not match the anchored head ${short(result.expectedHead, 16)}`);
  } else {
    console.log(`RESULT: INVALID — TAMPER DETECTED at step ${result.tamperedAt} (${result.verified}/${result.total} verified before the break)`);
  }
  return result.valid ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv).then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(err?.stack || String(err));
    process.exitCode = 2;
  });
}
