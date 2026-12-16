/*!
 * AEGIS-Evidence — RFC 3161 request building and token parsing, offline.
 * Runs against a real freetsa token committed as a fixture: no network needed.
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { buildTimeStampRequest, readStatus, readTstInfo } from '../bin/aegis-timestamp.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const HEAD = 'edcc9a685e16b86acda9cc5dd55295d6a015aac53414d2ee842582e0a4aea6c8';

test('TimeStampReq is a DER SEQUENCE carrying the SHA-256 OID and the head', () => {
  const req = buildTimeStampRequest(HEAD, Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]));
  assert.equal(req[0], 0x30, 'outer tag is SEQUENCE');
  assert.ok(req.includes(Buffer.from(HEAD, 'hex')), 'the head appears as an OCTET STRING payload');
  assert.ok(req.includes(Buffer.from([0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01])),
    'the SHA-256 object identifier is present');
  assert.ok(req.includes(Buffer.from([0x01, 0x01, 0xff])), 'certReq is TRUE');
});

test('a real freetsa token reports granted status', async () => {
  const der = await readFile(join(ROOT, 'tests/fixtures/freetsa-token.tsr'));
  assert.equal(readStatus(der), 0);
});

test('the token messageImprint matches the head it was requested for', async () => {
  const der = await readFile(join(ROOT, 'tests/fixtures/freetsa-token.tsr'));
  const info = readTstInfo(der);
  assert.ok(info, 'TSTInfo parsed out of the CMS token');
  assert.equal(info.hashedMessage, HEAD);
  assert.match(info.genTime, /^\d{14}\.\d{3}Z$/);
  assert.equal(info.policyOid, '1.2.3.4.1');
  assert.ok(info.serialNumber);
});

test('a token for a different head does not match', async () => {
  const der = await readFile(join(ROOT, 'tests/fixtures/freetsa-token.tsr'));
  const info = readTstInfo(der);
  assert.notEqual(info.hashedMessage, '0'.repeat(64));
});

test('garbage input is rejected instead of guessed at', () => {
  assert.equal(readTstInfo(Buffer.from([0x01, 0x02, 0x03])), null);
  assert.equal(readStatus(Buffer.from([0x01, 0x02, 0x03])), null);
});
