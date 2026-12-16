#!/usr/bin/env node
/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — record one agent step as a signed receipt.
 * File-level CLI over the core signer: every hash and every signature comes from
 * packages/core/aegis-receipt.mjs, so a chain written here is byte-identical to
 * one written in-process.
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import {
  canonical, createReceiptSigner, exportPublicKeyJwk, generateAgentKeys,
  receiptBody, sha256Hex, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { chainPosition, loadChainSet, writeJsonAtomic } from '../packages/core/chaindir.mjs';

const TE = new TextEncoder();
const short = (h, n = 12) => (h ? `${String(h).slice(0, n)}…` : '—');

async function readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }

async function resolvePayload(raw) {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).startsWith('@') ? await readFile(String(raw).slice(1), 'utf8') : String(raw);
  try { return JSON.parse(text); } catch { return text; }
}

const HELP = `AEGIS-Evidence · AEP v0.1 signer

  node bin/aegis-sign.mjs init --dir <chain-dir> --agent <agent-id>
  node bin/aegis-sign.mjs step --dir <chain-dir> --tool <tool-name> [options]
  node bin/aegis-sign.mjs head --dir <chain-dir>

  step options
    --input  <json | @file>   the tool call input  (hashed, never stored)
    --output <json | @file>   the tool call output (hashed, never stored)
    --error  <text>           the error a failed call raised (hashed as the output)
    --salt                    salt this input before hashing (low-entropy inputs)
    --witness-file <path>     append the new chain head to a witness log

  Exit 0 = receipt written · exit 2 = usage or read error`;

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

async function init(args) {
  const dir = args.dir || './aegis-evidence';
  const agentId = args.agent || args['agent-id'];
  if (!agentId) { console.error('init: --agent <agent-id> is required'); return 2; }
  await mkdir(dir, { recursive: true });
  const { privateKey, publicKey } = await generateAgentKeys(true);
  const privateJwk = await crypto.subtle.exportKey('jwk', privateKey);
  const publicJwk = await exportPublicKeyJwk(publicKey);
  const keyPath = join(dir, 'agent-key.jwk');
  await writeFile(keyPath, `${JSON.stringify(privateJwk, null, 2)}\n`, 'utf8');
  await chmod(keyPath, 0o600);
  await writeJsonAtomic(join(dir, 'chain.json'), {
    aep: 'AEP/0.1', agentId, exportedAt: new Date().toISOString(), publicKey: publicJwk, receipts: [],
  });
  console.log(`chain initialised for agent ${agentId}`);
  console.log(`  chain : ${join(dir, 'chain.json')}`);
  console.log(`  key   : ${keyPath} (private, mode 600)`);
  return 0;
}

async function step(args) {
  const dir = args.dir || './aegis-evidence';
  const toolName = args.tool;
  if (!toolName || toolName === true) { console.error('step: --tool <tool-name> is required'); return 2; }

  let set, privateJwk;
  try {
    set = await loadChainSet(dir);
    privateJwk = await readJson(join(dir, 'agent-key.jwk'));
  } catch (err) { console.error(`cannot read chain or key in ${dir}: ${err.message}`); return 2; }
  const { chain, activeName } = set;

  const { head, seq } = await chainPosition(chain);
  const privateKey = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signer = await createReceiptSigner({
    agentId: chain.agentId,
    privateKey,
    publicKey: await crypto.subtle.importKey('jwk', chain.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']),
    head,
    seq,
    saltInputs: args.salt === true,
  });

  const input = await resolvePayload(args.input === true ? undefined : args.input);
  const errorText = args.error && args.error !== true ? String(args.error) : null;
  const output = errorText ? null : await resolvePayload(args.output === true ? undefined : args.output);

  const run = wrapTool(String(toolName), async () => {
    if (errorText) throw new Error(errorText);
    return output;
  }, signer);

  try { await run(input); } catch { /* the receipt already covers the error */ }

  const receipts = Array.isArray(chain.receipts) ? chain.receipts : [];
  const receipt = signer.receipts().pop();
  receipts.push(receipt);
  chain.receipts = receipts;
  await writeJsonAtomic(join(dir, activeName), chain);

  const newHead = await sha256Hex(TE.encode(canonical(receiptBody(receipt))));
  if (args['witness-file'] && args['witness-file'] !== true) {
    const witnessPath = String(args['witness-file']);
    let existing = '';
    try { existing = await readFile(witnessPath, 'utf8'); } catch { existing = ''; }
    await writeFile(witnessPath, `${existing}${new Date().toISOString()}\t${chain.agentId}\t${receipt.seq}\t${newHead}\n`, 'utf8');
  }

  if (args.json === true) {
    console.log(JSON.stringify({ seq: receipt.seq, receiptId: receipt.receiptId, toolName: receipt.toolName, head: newHead }, null, 2));
  } else {
    console.log(`step ${receipt.seq} signed  ${String(receipt.toolName).padEnd(24)} ${receipt.receiptId}`);
    console.log(`  input  ${short(receipt.inputHash, 16)}`);
    console.log(`  output ${short(receipt.outputHash, 16)}`);
    console.log(`  head   ${short(newHead, 16)}`);
  }
  return 0;
}

async function head(args) {
  const dir = args.dir || './aegis-evidence';
  const { chain } = await loadChainSet(dir);
  const { head: value, seq } = await chainPosition(chain);
  if (args.json === true) console.log(JSON.stringify({ agentId: chain.agentId, receipts: seq, head: value }, null, 2));
  else console.log(`${chain.agentId}\treceipts ${seq}\thead ${value}`);
  return 0;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help === true || args.h === true) { console.log(HELP); return 0; }
  const command = args._[0];
  if (command === 'init') return init(args);
  if (command === 'step') return step(args);
  if (command === 'head') return head(args);
  console.error(HELP);
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(err?.message || String(err));
    process.exitCode = 2;
  });
}
