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
import { verifyChainWithRotation } from '../core/rotation.mjs';
import { loadAllChains } from '../core/chaindir.mjs';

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

/**
 * Verify several chain files as one continuous sequence, following the rotation
 * certificates that bridge them. The first chain's public key is the root; each
 * certificate hands the chain to the next key, and the receipts keep counting
 * from one file to the next.
 *
 * @param {Array<{file?:string, chain:object}>} chains  chain files in order
 * @param {Array} certificates  rotation certificates, in any order
 */
export async function verifyChainSet(chains, certificates = []) {
  if (!Array.isArray(chains) || !chains.length) throw new TypeError('verifyChainSet: chains must be a non-empty array');
  const receipts = [];
  const segments = [];
  for (const entry of chains) {
    const list = Array.isArray(entry?.chain?.receipts) ? entry.chain.receipts : [];
    segments.push({
      file: entry?.file ?? null,
      fromStep: receipts.length + 1,
      count: list.length,
      keyThumbprint: entry?.chain?.publicKey ? await keyThumbprint(entry.chain.publicKey) : null,
    });
    for (const receipt of list) receipts.push(receipt);
  }
  if (!receipts.length) {
    return { valid: false, verified: 0, total: 0, tamperedAt: null, steps: [], head: null, rotations: [], segments, reason: 'no receipts to verify' };
  }
  const rootKey = chains[0]?.chain?.publicKey ?? null;
  if (!rootKey) throw new TypeError('verifyChainSet: the first chain must carry a publicKey');

  for (let i = 0; i < receipts.length; i += 1) {
    if (receipts[i]?.seq !== i + 1) {
      return {
        valid: false, verified: i, total: receipts.length, tamperedAt: i + 1, steps: [], head: null,
        rotations: [], segments, reason: `out-of-sequence receipt (seq ${receipts[i]?.seq} at position ${i + 1})`,
      };
    }
  }
  const result = await verifyChainWithRotation(receipts, rootKey, certificates);
  return { ...result, segments, rootThumbprint: await keyThumbprint(rootKey) };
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

  --dir <dir>        verify a chain directory: every chain file in manifest order,
                     plus the rotation certificates that bridge them
  --chain <file>     verify several chain files as one sequence (repeatable)
  --rotations <file> rotation certificates for --chain mode
  --key <file>       public key JWK file, when the chain document has none
  --expect-head <h>  anchored chain head; detects a truncated or extended tail
  --json         machine-readable result
  --quiet        one-line result only

  exit 0 = VALID · exit 1 = TAMPER DETECTED · exit 2 = usage or read error`;

async function mainSet(args, dir, chainFiles, rotationsFile, flags) {
  const expectIndex = args.indexOf('--expect-head');
  const expectHead = expectIndex >= 0 && args[expectIndex + 1] ? String(args[expectIndex + 1]).toLowerCase() : null;

  let chains;
  let certificates = [];
  let source;
  try {
    if (dir) {
      const loaded = await loadAllChains(dir);
      chains = loaded.chains;
      certificates = loaded.certificates;
      source = dir;
    } else {
      chains = [];
      for (const file of chainFiles) chains.push({ file, chain: JSON.parse(await readFile(file, 'utf8')) });
      if (rotationsFile) certificates = JSON.parse(await readFile(rotationsFile, 'utf8'));
      source = chainFiles.join(' + ');
    }
  } catch (err) {
    console.error(`cannot read chain set: ${err.message}`);
    return 2;
  }

  const result = await verifyChainSet(chains, certificates);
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
      ? `VALID ${result.verified}/${result.total} verified across ${chains.length} chain(s)`
      : result.anchorMismatch ? 'INVALID — chain truncated or extended: head does not match the anchored head'
        : `INVALID — ${result.reason ? result.reason : `TAMPER DETECTED at step ${result.tamperedAt}`}`);
    return result.valid ? 0 : 1;
  }

  const rule = '─'.repeat(76);
  console.log(`\nAEGIS-Evidence · AEP v0.1 · chain set verifier`);
  console.log(rule);
  console.log(`  source     : ${source}`);
  console.log(`  chains     : ${chains.length} file(s) · ${result.total} receipt(s)`);
  console.log(`  root key   : ECDSA P-256 · thumbprint ${short(result.rootThumbprint, 16)}`);
  console.log(`  rotations  : ${certificates.length} certificate(s)`);
  console.log(rule);
  for (const segment of result.segments) {
    const span = segment.count ? `steps ${segment.fromStep}-${segment.fromStep + segment.count - 1}` : 'empty';
    console.log(`  ${String(segment.file).padEnd(20).slice(0, 20)} ${String(segment.count).padStart(3)} receipt(s)  ${span}`);
  }
  console.log(rule);
  for (const step of result.steps) {
    const name = String(step.toolName ?? '—').padEnd(26).slice(0, 26);
    if (step.status === 'VALID') console.log(`  step ${step.step}  VALID            ${name} ${short(step.hash, 16)}`);
    else console.log(`  step ${step.step}  TAMPER DETECTED  ${name} ${step.reason}`);
  }
  for (const rotation of result.rotations || []) {
    console.log(`  key rotated after step ${rotation.afterStep} · ${rotation.reason || 'no reason recorded'}`);
  }
  console.log(rule);
  if (result.valid) console.log(`RESULT: VALID — ${result.verified}/${result.total} verified · chain head ${short(result.head, 16)}`);
  else if (result.anchorMismatch) console.log(`RESULT: INVALID — chain truncated or extended: head ${short(result.head, 16)} does not match the anchored head ${short(result.expectedHead, 16)}`);
  else if (result.reason) console.log(`RESULT: INVALID — ${result.reason}`);
  else console.log(`RESULT: INVALID — TAMPER DETECTED at step ${result.tamperedAt} (${result.verified}/${result.total} verified before the break)`);
  return result.valid ? 0 : 1;
}

async function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) { console.log(HELP); return 0; }
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const collect = (name) => {
    const out = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === `--${name}` && args[i + 1] && !args[i + 1].startsWith('--')) out.push(args[i + 1]);
    }
    return out;
  };
  const dirIndex = args.indexOf('--dir');
  const chainFiles = collect('chain');
  if (dirIndex >= 0 || chainFiles.length) {
    return await mainSet(args, dirIndex >= 0 ? args[dirIndex + 1] : null, chainFiles, collect('rotations')[0] || null, flags);
  }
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
