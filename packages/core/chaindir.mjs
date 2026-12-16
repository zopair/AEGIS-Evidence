/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — chain directories on disk.
 *
 * A chain directory holds one or more chain files, a manifest that says which
 * one is current, the signing key, and the rotation certificates that bridge the
 * boundaries. The helpers here are the only place that knows that layout, so the
 * signer, the rotation tool and the verifier cannot drift apart.
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { GENESIS, canonical, receiptBody, sha256Hex } from './aegis-receipt.mjs';

const TE = new TextEncoder();

export async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

export async function writeJsonAtomic(path, value) {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

/**
 * Where a chain stands: the hash of its last receipt, or — for a chain that
 * started from a rotation hand-off — the head and sequence number it inherited.
 */
export async function chainPosition(chain) {
  const receipts = Array.isArray(chain?.receipts) ? chain.receipts : [];
  const offset = typeof chain?.startSeq === 'number' ? chain.startSeq : 0;
  if (receipts.length) {
    return {
      head: await sha256Hex(TE.encode(canonical(receiptBody(receipts[receipts.length - 1])))),
      seq: offset + receipts.length,
    };
  }
  if (chain?.startHead && typeof chain.startSeq === 'number') {
    return { head: chain.startHead, seq: chain.startSeq };
  }
  return { head: GENESIS, seq: 0 };
}

/**
 * Read a chain directory: the manifest when there is one, otherwise a single
 * chain.json. Returns the active chain file and its contents.
 */
export async function loadChainSet(dir) {
  try {
    const manifest = await readJson(join(dir, 'manifest.json'));
    const activeName = manifest.chains[manifest.chains.length - 1];
    return { manifest, activeName, chain: await readJson(join(dir, activeName)) };
  } catch {
    return { manifest: null, activeName: 'chain.json', chain: await readJson(join(dir, 'chain.json')) };
  }
}

/** Every chain file in order, with the certificates that bridge them. */
export async function loadAllChains(dir) {
  const { manifest, activeName, chain } = await loadChainSet(dir);
  const names = manifest ? manifest.chains : [activeName];
  const chains = [];
  for (const name of names) chains.push({ file: name, chain: await readJson(join(dir, name)) });
  let certificates = [];
  try { certificates = await readJson(join(dir, 'rotations.json')); } catch { certificates = []; }
  return { manifest, chains, certificates };
}
