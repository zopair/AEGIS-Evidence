#!/usr/bin/env node
/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — RFC 3161 head anchoring.
 *
 * Optional by design: this is the only script that touches the network, and
 * nothing else in the repository depends on it. Signing and chain verification
 * stay offline and unchanged.
 *
 * What it does without any dependency: builds a standards-compliant
 * TimeStampReq (ASN.1 DER), posts it to a public timestamp authority, and
 * verifies the returned token's messageImprint against the head it asked for.
 * That check is what proves the token is about this chain and not another.
 *
 * What it does not do on its own: verify the TSA's CMS signature. That needs
 * X.509 path validation, which is not something to hand-roll. When openssl is
 * installed the script runs `openssl ts -verify` and reports the result; when it
 * is not, the token is still saved, the imprint is still checked, and the exact
 * command to finish the job is printed.
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { GENESIS, canonical, receiptBody, sha256Hex } from '../packages/core/aegis-receipt.mjs';

export const DEFAULT_TSA = 'https://freetsa.org/tsr';
const CERT_BASE = 'https://freetsa.org/files';
const SHA256_OID = Buffer.from([0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01]);

/* ------------------------------- DER encoding ------------------------------- */

function derLength(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derInteger(buf) {
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0x00) i += 1;
  let body = buf.subarray(i);
  if (body[0] & 0x80) body = Buffer.concat([Buffer.from([0x00]), body]);
  return tlv(0x02, body);
}

function readTlv(buf, offset) {
  const tag = buf[offset];
  let len = buf[offset + 1];
  let header = 2;
  if (len & 0x80) {
    const count = len & 0x7f;
    len = 0;
    for (let i = 0; i < count; i += 1) len = (len << 8) | buf[offset + 2 + i];
    header = 2 + count;
  }
  return { tag, length: len, start: offset, contentStart: offset + header, contentEnd: offset + header + len, end: offset + header + len };
}

/** TimeStampReq ::= SEQUENCE { version, messageImprint, nonce, certReq } */
export function buildTimeStampRequest(headHex, nonce) {
  const imprint = tlv(0x30, Buffer.concat([
    tlv(0x30, Buffer.concat([SHA256_OID, tlv(0x05, Buffer.alloc(0))])),
    tlv(0x04, Buffer.from(headHex, 'hex')),
  ]));
  return tlv(0x30, Buffer.concat([
    derInteger(Buffer.from([0x01])),
    imprint,
    derInteger(nonce),
    tlv(0x01, Buffer.from([0xff])),
  ]));
}

/** PKIStatusInfo.status — the first integer inside the first element of the response. */
export function readStatus(der) {
  const root = readTlv(der, 0);
  if (root.tag !== 0x30) return null;
  const info = readTlv(der, root.contentStart);
  if (info.tag !== 0x30) return null;
  const status = readTlv(der, info.contentStart);
  if (status.tag !== 0x02) return null;
  let value = 0;
  for (let i = status.contentStart; i < status.contentEnd; i += 1) value = (value << 8) | der[i];
  return value;
}

/**
 * Pull TSTInfo out of the CMS token and read the messageImprint, genTime, policy
 * and nonce. Pure DER walking: no signature is checked here.
 */
export function readTstInfo(der) {
  try {
    const resp = readTlv(der, 0);
    if (resp.tag !== 0x30) return null;
    const statusInfo = readTlv(der, resp.contentStart);
    const contentInfo = readTlv(der, statusInfo.end);
    if (contentInfo.tag !== 0x30) return null;

    const oid = readTlv(der, contentInfo.contentStart);
    if (oid.tag !== 0x06) return null;
    const explicit = readTlv(der, oid.end);
    if (explicit.tag !== 0xa0) return null;
    const signedData = readTlv(der, explicit.contentStart);
    if (signedData.tag !== 0x30) return null;

    const version = readTlv(der, signedData.contentStart);
    const digestAlgs = readTlv(der, version.end);
    const encap = readTlv(der, digestAlgs.end);
    if (encap.tag !== 0x30) return null;

    const eContentType = readTlv(der, encap.contentStart);
    const eContentWrapper = readTlv(der, eContentType.end);
    if (eContentWrapper.tag !== 0xa0) return null;
    const eContent = readTlv(der, eContentWrapper.contentStart);
    if (eContent.tag !== 0x04) return null;

    const tstInfo = der.subarray(eContent.contentStart, eContent.contentEnd);
    const seq = readTlv(tstInfo, 0);
    if (seq.tag !== 0x30) return null;

    let cursor = seq.contentStart;
    const versionField = readTlv(tstInfo, cursor);
    cursor = versionField.end;
    const policyField = readTlv(tstInfo, cursor);
    cursor = policyField.end;
    const imprintSeq = readTlv(tstInfo, cursor);
    cursor = imprintSeq.end;
    const serial = readTlv(tstInfo, cursor);
    cursor = serial.end;
    const genTime = readTlv(tstInfo, cursor);

    const algId = readTlv(tstInfo, imprintSeq.contentStart);
    const hashed = readTlv(tstInfo, algId.end);
    if (hashed.tag !== 0x04) return null;

    const policyBytes = tstInfo.subarray(policyField.contentStart, policyField.contentEnd);
    const serialBytes = tstInfo.subarray(serial.contentStart, serial.contentEnd);
    const hex = (b) => Buffer.from(b).toString('hex');

    return {
      hashedMessage: hex(tstInfo.subarray(hashed.contentStart, hashed.contentEnd)),
      genTime: genTime.tag === 0x18 ? tstInfo.subarray(genTime.contentStart, genTime.contentEnd).toString('ascii') : null,
      policyOid: decodeOid(policyBytes),
      serialNumber: serialBytes.length ? BigInt(`0x${hex(serialBytes)}`).toString(10) : null,
    };
  } catch {
    return null;
  }
}

function decodeOid(bytes) {
  if (!bytes || !bytes.length) return null;
  const parts = [Math.floor(bytes[0] / 40), bytes[0] % 40];
  let value = 0;
  for (let i = 1; i < bytes.length; i += 1) {
    value = (value << 7) | (bytes[i] & 0x7f);
    if (!(bytes[i] & 0x80)) { parts.push(value); value = 0; }
  }
  return parts.join('.');
}

/* --------------------------------- helpers --------------------------------- */

async function readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }

function hasOpenssl() {
  try { return spawnSync('openssl', ['version'], { encoding: 'utf8' }).status === 0; } catch { return false; }
}

export async function ensureTsaCerts(dir) {
  const certDir = join(dir, 'certs');
  await mkdir(certDir, { recursive: true });
  const ca = join(certDir, 'freetsa-cacert.pem');
  const tsaCert = join(certDir, 'freetsa-tsa.crt');
  for (const [path, url] of [[ca, `${CERT_BASE}/cacert.pem`], [tsaCert, `${CERT_BASE}/tsa.crt`]]) {
    try { await readFile(path); continue; } catch { /* not cached */ }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`cannot fetch ${url}: HTTP ${response.status}`);
    await writeFile(path, await response.text(), 'utf8');
  }
  return { ca, tsaCert };
}

export function opensslVerify(tsrPath, headHex, caPath, tsaCertPath) {
  const args = ['ts', '-verify', '-digest', headHex, '-in', tsrPath, '-CAfile', caPath];
  if (tsaCertPath) args.push('-untrusted', tsaCertPath);
  const run = spawnSync('openssl', args, { encoding: 'utf8' });
  return { ok: run.status === 0, output: `${run.stdout || ''}${run.stderr || ''}`.trim() };
}

export async function chainHead(chain) {
  const receipts = Array.isArray(chain.receipts) ? chain.receipts : [];
  if (!receipts.length) return { head: GENESIS, seq: 0 };
  return { head: await sha256Hex(new TextEncoder().encode(canonical(receiptBody(receipts[receipts.length - 1])))), seq: receipts.length };
}

const short = (h, n = 16) => (h ? `${String(h).slice(0, n)}…` : '—');

const HELP = `AEGIS-Evidence · RFC 3161 head anchoring (optional, needs network)

  node bin/aegis-timestamp.mjs stamp --chain <chain.json> [--out <dir>] [--tsa <url>] [--json]
  node bin/aegis-timestamp.mjs verify <token.tsr> --head <hex> [--ca <pem>] [--tsa-cert <crt>] [--json]

  stamp    asks a public timestamp authority to sign the chain head, saves the .tsr token,
           checks the token's messageImprint against the head, and appends a log line
  verify   re-checks a saved token: messageImprint always, CMS signature when openssl is present

  Exit 0 = granted and the imprint matches (and the signature verifies when checked)
  Exit 1 = imprint mismatch or signature invalid
  Exit 2 = usage, network or TSA error`;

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

async function stamp(args) {
  const chainPath = typeof args.chain === 'string' ? args.chain : null;
  const head = typeof args.head === 'string' ? args.head.toLowerCase() : null;
  if (!chainPath && !head) { console.error(HELP); return 2; }

  let seq = null, agentId = null, headHex = head;
  if (!headHex) {
    const chain = await readJson(chainPath);
    const h = await chainHead(chain);
    headHex = h.head; seq = h.seq; agentId = chain.agentId;
  }
  if (!/^[0-9a-f]{64}$/.test(headHex)) { console.error('stamp: need a 64-character lowercase hex head'); return 2; }

  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(8)));
  nonce[0] &= 0x7f;
  const request = buildTimeStampRequest(headHex, nonce);
  const tsa = typeof args.tsa === 'string' ? args.tsa : DEFAULT_TSA;

  let response;
  try {
    response = await fetch(tsa, {
      method: 'POST',
      headers: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' },
      body: request,
    });
  } catch (err) {
    console.error(`cannot reach the timestamp authority ${tsa}: ${err.message}`);
    console.error('this script needs network access; signing and verification do not');
    return 2;
  }
  if (!response.ok) { console.error(`timestamp authority returned HTTP ${response.status}`); return 2; }
  const der = Buffer.from(await response.arrayBuffer());
  const status = readStatus(der);
  if (status === null) { console.error('reply is not a readable RFC 3161 response'); return 2; }
  if (status !== 0 && status !== 1) { console.error(`timestamp authority refused the request (PKIStatus ${status})`); return 2; }

  const info = readTstInfo(der);
  const imprintMatch = info ? info.hashedMessage === headHex : false;

  const outDir = typeof args.out === 'string' ? args.out : (chainPath ? join(chainPath, '..', 'timestamps') : 'timestamps');
  await mkdir(outDir, { recursive: true });
  const tsrPath = join(outDir, `${headHex.slice(0, 16)}.tsr`);
  await writeFile(tsrPath, der);

  let signature = { checked: false, ok: null, output: null };
  if (hasOpenssl()) {
    try {
      const certs = await ensureTsaCerts(outDir);
      signature = { checked: true, ...opensslVerify(tsrPath, headHex, certs.ca, certs.tsaCert) };
    } catch (err) {
      signature = { checked: true, ok: false, output: err.message };
    }
  }

  const record = {
    head: headHex, seq, agentId, tsa, requestedAt: new Date().toISOString(), pkiStatus: status,
    token: tsrPath, tokenBytes: der.length,
    imprintMatch, genTime: info ? info.genTime : null, policyOid: info ? info.policyOid : null,
    serialNumber: info ? info.serialNumber : null,
    signatureChecked: signature.checked, signatureValid: signature.ok,
  };
  let log = '';
  try { log = await readFile(join(outDir, 'log.jsonl'), 'utf8'); } catch { log = ''; }
  await writeFile(join(outDir, 'log.jsonl'), `${log}${JSON.stringify(record)}\n`, 'utf8');

  const failed = !imprintMatch || signature.ok === false;
  if (args.json === true) { console.log(JSON.stringify(record, null, 2)); return failed ? 1 : 0; }

  console.log(`timestamp granted for head ${short(headHex)}`);
  console.log(`  authority : ${tsa}`);
  console.log(`  token     : ${tsrPath} (${der.length} bytes)`);
  if (info && info.genTime) console.log(`  signed at : ${info.genTime}`);
  if (info && info.policyOid) console.log(`  policy    : ${info.policyOid}`);
  console.log(`  imprint   : ${imprintMatch ? 'MATCH — the token is about this head' : 'MISMATCH — the token is about a different value'}`);
  if (!signature.checked) {
    console.log('  signature : not checked — openssl is not installed');
    console.log(`  to finish : openssl ts -verify -digest ${headHex} -in ${tsrPath} -CAfile <ca.pem> -untrusted <tsa.crt>`);
  } else if (signature.ok) {
    console.log('  signature : VALID — the authority signed this token');
  } else {
    console.log(`  signature : NOT VALID — ${signature.output}`);
  }
  return failed ? 1 : 0;
}

async function verify(args) {
  const file = args._[1];
  if (!file) { console.error(HELP); return 2; }
  const headHex = typeof args.head === 'string' ? args.head.toLowerCase() : null;
  if (!headHex || !/^[0-9a-f]{64}$/.test(headHex)) { console.error('verify: --head <64 hex> is required'); return 2; }

  let der;
  try { der = await readFile(file); } catch (err) { console.error(`cannot read token: ${err.message}`); return 2; }
  const info = readTstInfo(der);
  const imprintMatch = info ? info.hashedMessage === headHex : false;

  let signature = { checked: false, ok: null, output: null };
  const ca = typeof args.ca === 'string' ? args.ca : null;
  if (ca && hasOpenssl()) {
    signature = { checked: true, ...opensslVerify(file, headHex, ca, typeof args['tsa-cert'] === 'string' ? args['tsa-cert'] : null) };
  }

  const ok = imprintMatch && signature.ok !== false;
  if (args.json === true) {
    console.log(JSON.stringify({ ok, imprintMatch, genTime: info?.genTime ?? null, signatureChecked: signature.checked, signatureValid: signature.ok, output: signature.output }, null, 2));
    return ok ? 0 : 1;
  }
  console.log(`token ${file}`);
  console.log(`  head      : ${headHex}`);
  console.log(`  imprint   : ${imprintMatch ? 'MATCH' : 'MISMATCH'}`);
  if (info?.genTime) console.log(`  signed at : ${info.genTime}`);
  console.log(`  signature : ${signature.checked ? (signature.ok ? 'VALID' : `NOT VALID — ${signature.output}`) : 'not checked (pass --ca with the TSA root, and install openssl)'}`);
  console.log(`RESULT: ${ok ? 'VALID' : 'INVALID'}`);
  return ok ? 0 : 1;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help === true || args.h === true) { console.log(HELP); return 0; }
  const command = args._[0];
  if (command === 'stamp') return stamp(args);
  if (command === 'verify') return verify(args);
  console.error(HELP);
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(err?.message || String(err));
    process.exitCode = 2;
  });
}
