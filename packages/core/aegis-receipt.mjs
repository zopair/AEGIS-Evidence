/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — cryptographic execution receipts.
 * Zero dependencies. Web Crypto only. Runs in browsers and Node.js 20+.
 * (c) 2026 Aly Hussein Zopair — MIT
 */

export const AEP_VERSION = 'AEP/0.1';
export const GENESIS = 'GENESIS';
export const RECEIPT_FIELDS = Object.freeze([
  'receiptId', 'agentId', 'toolName', 'seq',
  'inputHash', 'outputHash', 'prevReceiptHash', 'timestamp',
]);

/**
 * Fields that appear only when used. They are signed like any other field, but
 * receipts that do not carry them verify exactly as before, so adding one never
 * breaks an existing chain.
 */
export const OPTIONAL_RECEIPT_FIELDS = Object.freeze(['inputSalt']);

const TE = new TextEncoder();
const TD = new TextDecoder();
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const KEY_ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' };

/* ------------------------------ encoding ------------------------------ */

export function toBase64Url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < b.length) out += B64[(n >> 6) & 63];
    if (i + 2 < b.length) out += B64[n & 63];
  }
  return out;
}

export function fromBase64Url(text) {
  const s = String(text).replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let acc = 0, bits = 0, p = 0;
  for (const ch of s) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error(`invalid base64url character: ${ch}`);
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[p++] = (acc >> bits) & 0xff; }
  }
  return out.subarray(0, p);
}

/** Deterministic JSON: object keys sorted, no whitespace. Same bytes on every runtime. */
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

export async function sha256Hex(value) {
  const bytes = typeof value === 'string' ? TE.encode(value)
    : value instanceof Uint8Array ? value : TE.encode(canonical(value));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function gzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Compact transport form of a receipt body: gzip + Base64URL. */
export async function packProof(body) {
  return toBase64Url(await gzip(TE.encode(canonical(body))));
}

/** Inverse of packProof — returns the canonical body string it was built from. */
export async function unpackProof(proof) {
  return TD.decode(await gunzip(fromBase64Url(proof)));
}

/* -------------------------------- keys -------------------------------- */

/** ECDSA P-256 pair. The private key is non-extractable by default. */
export async function generateAgentKeys(extractablePrivateKey = false) {
  const pair = await crypto.subtle.generateKey(KEY_ALG, extractablePrivateKey, ['sign', 'verify']);
  return { privateKey: pair.privateKey, publicKey: pair.publicKey };
}

export function exportPublicKeyJwk(publicKey) {
  return crypto.subtle.exportKey('jwk', publicKey);
}

export function importPublicKeyJwk(jwk) {
  return crypto.subtle.importKey('jwk', jwk, KEY_ALG, true, ['verify']);
}

/* ---------------------------- signer & chain ---------------------------- */

/**
 * Create the signing identity and its chain state.
 * One signer == one agent == one receipt chain.
 */
export async function createReceiptSigner({ agentId, privateKey, publicKey, head = GENESIS, seq = 0, saltInputs = false } = {}) {
  if (!agentId || typeof agentId !== 'string') throw new TypeError('createReceiptSigner: agentId is required');
  if (!privateKey || !publicKey) throw new TypeError('createReceiptSigner: privateKey and publicKey are required');
  const chain = { head, seq, receipts: [] };

  return {
    agentId,
    saltInputs: saltInputs === true,
    chain,
    receipts: () => chain.receipts.slice(),
    head: () => chain.head,
    publicKeyJwk: () => exportPublicKeyJwk(publicKey),
    async sign(bytes) {
      const raw = await crypto.subtle.sign(SIGN_ALG, privateKey, bytes);
      return toBase64Url(new Uint8Array(raw));
    },
    async verify(bytes, signature) {
      return crypto.subtle.verify(SIGN_ALG, publicKey, fromBase64Url(signature), bytes);
    },
  };
}

function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function newReceiptId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `aep_${toBase64Url(bytes)}`;
}

/**
 * Wrap any tool function so every call emits a signed receipt chained to the
 * previous one. The tool's input and output are hashed, never stored.
 *
 *   const readFile = wrapTool('read_file', fs.readFile, signer);
 */
export function wrapTool(toolName, fn, signer) {
  if (typeof toolName !== 'string' || !toolName) throw new TypeError('wrapTool: toolName must be a non-empty string');
  if (typeof fn !== 'function') throw new TypeError('wrapTool: fn must be a function');
  if (!signer || !signer.chain || typeof signer.sign !== 'function') {
    throw new TypeError('wrapTool: signer must be created by createReceiptSigner()');
  }
  const { chain } = signer;

  return async function aepWrappedTool(...args) {
    const timestamp = new Date().toISOString();
    const payload = args.length === 1 ? args[0] : args;
    // Opt-in per-receipt salt: a low-entropy input (a flag, an amount to a known
    // supplier) is otherwise recoverable by hashing a few thousand guesses.
    const inputSalt = signer.saltInputs ? randomHex(16) : null;
    const inputHash = await sha256Hex(inputSalt ? { inputSalt, input: payload } : payload);
    let output, failure = null;
    try {
      output = await fn.apply(this, args);
    } catch (err) {
      failure = err;
      output = { error: String((err && err.message) || err) };
    }
    const outputHash = await sha256Hex(output);

    const body = {
      receiptId: newReceiptId(),
      agentId: signer.agentId,
      toolName,
      seq: chain.seq + 1,
      inputHash,
      outputHash,
      prevReceiptHash: chain.head,
      timestamp,
      ...(inputSalt ? { inputSalt } : {}),
    };
    const bytes = TE.encode(canonical(body));
    const receipt = { ...body, signature: await signer.sign(bytes), compactProof: await packProof(body) };

    chain.head = await sha256Hex(bytes);
    chain.seq = body.seq;
    chain.receipts.push(receipt);

    if (failure) throw failure;
    return output;
  };
}

/** The signed fields of a receipt, in canonical form. */
export function receiptBody(receipt) {
  const body = {};
  for (const field of RECEIPT_FIELDS) body[field] = receipt?.[field] ?? null;
  for (const field of OPTIONAL_RECEIPT_FIELDS) {
    const value = receipt?.[field];
    if (value !== undefined && value !== null) body[field] = value;
  }
  return body;
}

/** Hash a receipt body — this is the value the next receipt chains to. */
export async function receiptHash(receipt) {
  return sha256Hex(TE.encode(canonical(receiptBody(receipt))));
}
