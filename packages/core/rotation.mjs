/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — key rotation inside a single chain.
 *
 * A v0.1 chain pins one key for its whole length. Rotating a key must not mean
 * starting a new chain, because a new chain throws away the history it exists
 * to protect. Instead the outgoing key signs a rotation certificate that names
 * the incoming key and pins the exact chain head it hands over. The next
 * receipt continues from that same head, so the chain stays unbroken and the
 * new key inherits trust from the old one rather than from the verifier.
 *
 *   const cert = await createRotationCertificate({ oldSigner, newPublicKey });
 *   const signer = await createRotatedSigner({ certificate: cert, privateKey, publicKey });
 *   const result = await verifyChainWithRotation(receipts, rootPublicKeyJwk, [cert]);
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import {
  GENESIS, canonical, createReceiptSigner, exportPublicKeyJwk,
  fromBase64Url, importPublicKeyJwk, sha256Hex,
} from './aegis-receipt.mjs';

const TE = new TextEncoder();
const ALG = { name: 'ECDSA', hash: 'SHA-256' };

export const ROTATION_TYPE = 'AEP-ROTATION/0.1';

const CERT_FIELDS = Object.freeze([
  'type', 'agentId', 'newAgentId', 'prevReceiptHash', 'prevSeq',
  'oldPublicKeyJwk', 'newPublicKeyJwk', 'issuedAt', 'reason',
]);

/** The signed fields of a rotation certificate, in canonical form. */
export function rotationBody(cert) {
  const body = {};
  for (const field of CERT_FIELDS) body[field] = cert?.[field] ?? null;
  return body;
}

/** Hash of a rotation certificate body — a stable id for the hand-off. */
export async function rotationHash(cert) {
  return sha256Hex(TE.encode(canonical(rotationBody(cert))));
}

/**
 * The outgoing key signs the hand-off. It names the incoming public key and
 * pins the head and sequence number the chain will continue from.
 */
export async function createRotationCertificate({
  oldSigner, newPublicKey, newAgentId = null, reason = '',
} = {}) {
  if (!oldSigner || typeof oldSigner.sign !== 'function' || !oldSigner.chain) {
    throw new TypeError('createRotationCertificate: oldSigner must be created by createReceiptSigner()');
  }
  if (!newPublicKey) throw new TypeError('createRotationCertificate: newPublicKey is required');
  if (oldSigner.chain.head === GENESIS) {
    throw new Error('createRotationCertificate: sign at least one step before rotating, so the hand-off pins real history');
  }
  const cert = {
    type: ROTATION_TYPE,
    agentId: oldSigner.agentId,
    newAgentId: newAgentId || oldSigner.agentId,
    prevReceiptHash: oldSigner.chain.head,
    prevSeq: oldSigner.chain.seq,
    oldPublicKeyJwk: await oldSigner.publicKeyJwk(),
    newPublicKeyJwk: await exportPublicKeyJwk(newPublicKey),
    issuedAt: new Date().toISOString(),
    reason,
  };
  const signature = await oldSigner.sign(TE.encode(canonical(cert)));
  return { ...cert, signature };
}

/** Verify a rotation certificate against the key that signed it. */
export async function verifyRotationCertificate(cert) {
  if (!cert || cert.type !== ROTATION_TYPE) return false;
  if (!cert.oldPublicKeyJwk || !cert.signature) return false;
  const key = await importPublicKeyJwk(cert.oldPublicKeyJwk);
  return crypto.subtle.verify(ALG, key, fromBase64Url(cert.signature), TE.encode(canonical(rotationBody(cert))));
}

/**
 * Continue the chain with the incoming key. Refuses a certificate that does
 * not verify, or that names a different key than the one being installed.
 */
export async function createRotatedSigner({ certificate, privateKey, publicKey, agentId } = {}) {
  if (!certificate) throw new TypeError('createRotatedSigner: certificate is required');
  if (!privateKey || !publicKey) throw new TypeError('createRotatedSigner: privateKey and publicKey are required');
  if (!(await verifyRotationCertificate(certificate))) {
    throw new Error('createRotatedSigner: rotation certificate signature is invalid');
  }
  const jwk = await exportPublicKeyJwk(publicKey);
  if (canonical(jwk) !== canonical(certificate.newPublicKeyJwk)) {
    throw new Error('createRotatedSigner: rotation certificate does not name this public key');
  }
  return createReceiptSigner({
    agentId: agentId || certificate.newAgentId || certificate.agentId,
    privateKey,
    publicKey,
    head: certificate.prevReceiptHash,
    seq: certificate.prevSeq,
  });
}

async function verifiesUnder(jwk, receipt) {
  if (!jwk || typeof jwk !== 'object' || jwk.kty !== 'EC') return false;
  const key = await importPublicKeyJwk(jwk);
  const body = {};
  for (const field of ['receiptId', 'agentId', 'toolName', 'seq', 'inputHash', 'outputHash', 'prevReceiptHash', 'timestamp']) {
    body[field] = receipt?.[field] ?? null;
  }
  try {
    return await crypto.subtle.verify(ALG, key, fromBase64Url(receipt.signature), TE.encode(canonical(body)));
  } catch {
    return false;
  }
}

/**
 * Verify a chain that may contain key rotations. Starts at the root key, and at
 * each boundary looks for a rotation certificate signed by the key currently in
 * force. An unsigned key change fails exactly like a forgery, because that is
 * what it is.
 */
export async function verifyChainWithRotation(receipts, rootPublicKey, certificates = []) {
  if (!Array.isArray(receipts)) throw new TypeError('verifyChainWithRotation: receipts must be an array');
  if (!rootPublicKey) throw new TypeError('verifyChainWithRotation: a root public key (CryptoKey or JWK) is required');
  const certs = Array.isArray(certificates) ? certificates : [certificates];

  let keyJwk = rootPublicKey.type ? await exportPublicKeyJwk(rootPublicKey) : rootPublicKey;
  let expectedPrev = GENESIS;
  const steps = [];
  const rotations = [];
  let head = null;

  const fail = (step, reason) => {
    steps.push({ ...step, status: 'TAMPER DETECTED', reason, hash: null });
    return { valid: false, verified: steps.filter((s) => s.status === 'VALID').length, total: receipts.length, tamperedAt: step.step, steps, head: null, rotations };
  };

  for (let i = 0; i < receipts.length; i += 1) {
    const receipt = receipts[i];
    const step = { step: i + 1, receiptId: receipt?.receiptId ?? null, toolName: receipt?.toolName ?? null };

    if (receipt?.prevReceiptHash !== expectedPrev) {
      return fail(step, `chain break: prevReceiptHash does not match step ${i}`);
    }

    if (!(await verifiesUnder(keyJwk, receipt))) {
      const cert = certs.find((c) => c
        && c.prevReceiptHash === expectedPrev
        && c.prevSeq === i
        && (c.newAgentId || c.agentId) === receipt.agentId
        && canonical(c.oldPublicKeyJwk) === canonical(keyJwk));
      if (!cert || !(await verifyRotationCertificate(cert))) {
        return fail(step, 'signature does not match any key in force (unsigned key change or altered receipt)');
      }
      keyJwk = cert.newPublicKeyJwk;
      rotations.push({ afterStep: i, at: cert.issuedAt, reason: cert.reason, certificateHash: await rotationHash(cert) });
      if (!(await verifiesUnder(keyJwk, receipt))) {
        return fail(step, 'receipt does not verify under the key named by the rotation certificate');
      }
    }

    const body = {};
    for (const field of ['receiptId', 'agentId', 'toolName', 'seq', 'inputHash', 'outputHash', 'prevReceiptHash', 'timestamp']) {
      body[field] = receipt?.[field] ?? null;
    }
    head = await sha256Hex(TE.encode(canonical(body)));
    expectedPrev = head;
    steps.push({ ...step, status: 'VALID', reason: rotations.some((r) => r.afterStep === i - 1) ? 'signature verified · rotated key · chain link intact' : 'signature verified · chain link intact', hash: head });
  }

  return { valid: true, verified: steps.length, total: receipts.length, tamperedAt: null, steps, head, rotations };
}
