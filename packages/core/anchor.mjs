/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — chain-head anchoring.
 *
 * A receipt chain cannot see its own tail being truncated. Anchoring pins the
 * head hash somewhere outside the chain, so a later verifier can prove the
 * chain it was given is the chain that existed at anchor time.
 *
 * Two backends ship here, both free and credential-free:
 *   - fileAnchor: an append-only witness file outside the chain directory.
 *   - rfc3161Anchor: a free RFC 3161 timestamp authority over HTTP.
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { appendFile, readFile } from 'node:fs/promises';

/* ------------------------------ DER helpers ------------------------------ */

const concat = (parts) => {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
};

function derLength(n) {
  if (n < 0x80) return Uint8Array.of(n);
  const bytes = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

const der = (tag, body) => concat([Uint8Array.of(tag), derLength(body.length), body]);
const derSeq = (...parts) => der(0x30, concat(parts));
const derNull = () => Uint8Array.of(0x05, 0x00);
const derInt = (n) => {
  const bytes = [];
  let v = n;
  do { bytes.unshift(v & 0xff); v >>= 8; } while (v > 0);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return der(0x02, Uint8Array.from(bytes));
};
const derBool = (v) => der(0x01, Uint8Array.of(v ? 0xff : 0x00));
const derOctets = (bytes) => der(0x04, bytes);

/** OID 2.16.840.1.101.3.4.2.1 — SHA-256. */
const OID_SHA256 = Uint8Array.of(0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01);

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function readTlv(bytes, offset) {
  const tag = bytes[offset];
  let len = bytes[offset + 1];
  let start = offset + 2;
  if (len & 0x80) {
    const count = len & 0x7f;
    len = 0;
    for (let i = 0; i < count; i += 1) len = (len << 8) | bytes[start + i];
    start += count;
  }
  return { tag, start, end: start + len, bytes: bytes.subarray(start, start + len) };
}

/* ------------------------------- file anchor ------------------------------ */

/**
 * Append-only witness file. Each line: ISO timestamp, head hash, label.
 * Keep it outside the directory that holds the chains.
 */
export function createFileAnchor({ path, label = 'witness' } = {}) {
  if (!path) throw new TypeError('createFileAnchor: path is required');
  return {
    kind: 'file',
    async anchor(head, { note = '' } = {}) {
      if (typeof head !== 'string' || !/^[0-9a-f]{64}$/.test(head)) {
        throw new TypeError('anchor: head must be a 64-character lowercase hex hash');
      }
      const at = new Date().toISOString();
      const line = `${at}\t${head}\t${label}${note ? `\t${note}` : ''}\n`;
      await appendFile(path, line, 'utf8');
      return { kind: 'file', path, at, head, label, note };
    },
    async verify(anchorRef, head) {
      const text = await readFile(path, 'utf8');
      const found = text.split('\n').some((line) => line.includes(anchorRef.head));
      return { ok: found && anchorRef.head === head, found, expected: anchorRef.head, actual: head };
    },
  };
}

/* ------------------------------ RFC 3161 TSA ----------------------------- */

/**
 * Free RFC 3161 timestamp authority. No credential, no account.
 * Returns the TSA response token plus the digest that was timestamped.
 */
export function createRfc3161Anchor({ url = 'https://freetsa.org/tsr', nonce = true } = {}) {
  return {
    kind: 'rfc3161',
    url,
    async anchor(head) {
      if (typeof head !== 'string' || !/^[0-9a-f]{64}$/.test(head)) {
        throw new TypeError('anchor: head must be a 64-character lowercase hex hash');
      }
      const messageImprint = derSeq(derSeq(OID_SHA256, derNull()), derOctets(fromHex(head)));
      const request = derSeq(derInt(1), messageImprint, ...(nonce ? [derInt(Date.now())] : []));
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/timestamp-query' },
        body: request,
      });
      if (!res.ok) throw new Error(`TSA responded ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const outer = readTlv(bytes, 0);
      const statusInfo = readTlv(bytes, outer.start);
      const status = readTlv(bytes, statusInfo.start);
      const granted = status.bytes.length > 0 && status.bytes[status.bytes.length - 1] <= 1;
      const tokenStart = statusInfo.end;
      const token = bytes.subarray(tokenStart, outer.end);
      return {
        kind: 'rfc3161', url, head, at: new Date().toISOString(), granted,
        tokenBytes: token.length,
        token: Buffer.from(token).toString('base64'),
        requestBytes: request.length,
      };
    },
    async verify(anchorRef, head) {
      // The token is evidence held by the TSA; v0.1 records it but does not
      // verify the CMS signature inside it. Compare the digest we anchored.
      return { ok: anchorRef.head === head, expected: anchorRef.head, actual: head, tokenVerified: false };
    },
  };
}
