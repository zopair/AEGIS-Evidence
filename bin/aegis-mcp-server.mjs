#!/usr/bin/env node
/*!
 * AEGIS-Evidence MCP server — signed execution receipts for MCP tool calls.
 *
 *   node bin/aegis-mcp-server.mjs          # stdio MCP server, zero dependencies
 *   npx -y @zopair/aegis-evidence aegis-mcp-server   # once published
 *
 * Tools: aegis_sign_step, aegis_verify_chain, aegis_anchor_head.
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  createReceiptSigner, generateAgentKeys, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { createFileAnchor, createRfc3161Anchor } from '../packages/core/anchor.mjs';
import { verifyChain } from '../packages/verifier/verify-cli.mjs';

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'aegis-evidence', version: '0.2.2' };

const TOOLS = [
  {
    name: 'aegis_sign_step',
    description: 'Sign one agent step and emit an AEP receipt chained to the previous receipt. '
      + 'Only hashes of the input and output are recorded; the payloads never enter the receipt.',
    inputSchema: {
      type: 'object',
      properties: {
        toolName: { type: 'string', description: 'Name of the tool call being signed, e.g. execute_payment.' },
        input: { description: 'The tool input. Hashed, never stored.' },
        output: { description: 'The tool output. Hashed, never stored.' },
        agentId: { type: 'string', description: 'Optional agent identity for a new chain.' },
      },
      required: ['toolName'],
    },
  },
  {
    name: 'aegis_verify_chain',
    description: 'Verify a receipt chain: every signature, every compactProof and every chain link. '
      + 'Stops at the first failure and reports the exact step.',
    inputSchema: {
      type: 'object',
      properties: {
        receipts: { type: 'array', description: 'Receipts to verify. Omit to verify this server\'s own chain.' },
        publicKey: { type: 'object', description: 'JWK of the signing agent. Omit with receipts to use this server\'s key.' },
        expectHead: { type: 'string', description: 'Optional anchored head hash, to detect a truncated tail.' },
      },
    },
  },
  {
    name: 'aegis_anchor_head',
    description: 'Pin the current chain head outside the chain so silent tail truncation becomes detectable. '
      + 'Backends: file (append-only witness file, default) or rfc3161 (free timestamp authority, no credential).',
    inputSchema: {
      type: 'object',
      properties: {
        backend: { type: 'string', enum: ['file', 'rfc3161'], description: 'Anchor backend. Default file.' },
        note: { type: 'string', description: 'Optional note stored with the anchor.' },
        head: { type: 'string', description: 'Head to anchor. Omit to anchor this server\'s current head.' },
      },
    },
  },
];

/* --------------------------------- state --------------------------------- */

const state = {
  agentId: process.env.AEGIS_AGENT_ID || 'agent:mcp-server',
  signer: null,
  publicKeyJwk: null,
  anchorFile: process.env.AEGIS_ANCHOR_FILE || join(homedir(), '.aegis-witness.log'),
  anchors: [],
};

async function ensureSigner() {
  if (state.signer) return state.signer;
  const { privateKey, publicKey } = await generateAgentKeys();
  state.signer = await createReceiptSigner({ agentId: state.agentId, privateKey, publicKey });
  state.publicKeyJwk = await state.signer.publicKeyJwk();
  return state.signer;
}

/* --------------------------------- tools --------------------------------- */

const handlers = {
  async aegis_sign_step(args = {}) {
    if (!args.toolName) throw new Error('toolName is required');
    if (args.agentId && args.agentId !== state.agentId) {
      state.agentId = args.agentId;
      state.signer = null;
      state.publicKeyJwk = null;
    }
    const signer = await ensureSigner();
    const tool = wrapTool(args.toolName, async (input) => (input === undefined ? null : input), signer);
    const output = await tool(args.input === undefined ? null : args.input);
    const receipt = signer.receipts().at(-1);
    return {
      receipt,
      seq: receipt.seq,
      head: signer.head(),
      agentId: state.agentId,
      publicKey: state.publicKeyJwk,
      note: 'output hashed, not stored',
      outputHashEcho: receipt.outputHash,
      outputReturned: output === null ? null : 'hashed only',
    };
  },

  async aegis_verify_chain(args = {}) {
    const signer = await ensureSigner();
    const receipts = Array.isArray(args.receipts) && args.receipts.length ? args.receipts : signer.receipts();
    const publicKey = args.publicKey || state.publicKeyJwk;
    const result = await verifyChain(receipts, publicKey);
    if (args.expectHead && result.valid && result.head !== args.expectHead) {
      result.valid = false;
      result.anchorMismatch = true;
      result.expectedHead = args.expectHead;
    }
    return result;
  },

  async aegis_anchor_head(args = {}) {
    const signer = await ensureSigner();
    const head = args.head || signer.head();
    if (head === 'GENESIS') throw new Error('nothing to anchor yet: sign at least one step first');
    const backend = args.backend === 'rfc3161'
      ? createRfc3161Anchor({ url: process.env.AEGIS_TSA_URL || 'https://freetsa.org/tsr' })
      : createFileAnchor({ path: state.anchorFile, label: state.agentId });
    const anchorRef = await backend.anchor(head, { note: args.note || '' });
    state.anchors.push(anchorRef);
    return {
      anchored: true,
      head,
      backend: anchorRef.kind,
      reference: anchorRef.kind === 'file'
        ? { path: anchorRef.path, at: anchorRef.at }
        : { url: anchorRef.url, at: anchorRef.at, granted: anchorRef.granted, tokenBytes: anchorRef.tokenBytes, token: anchorRef.token },
      verify: 'pass expectHead=' + head + ' to aegis_verify_chain, or run verify-cli.mjs --expect-head ' + head,
    };
  },
};

/* ------------------------------ JSON-RPC ------------------------------ */

async function handle(message) {
  const { id, method, params } = message;

  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    } };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }

  if (method === 'tools/call') {
    const name = params && params.name;
    const handler = handlers[name];
    if (!handler) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool: ${name}` } };
    }
    try {
      const result = await handler((params && params.arguments) || {});
      return { jsonrpc: '2.0', id, result: {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      } };
    } catch (err) {
      return { jsonrpc: '2.0', id, result: {
        content: [{ type: 'text', text: `error: ${err.message}` }],
        isError: true,
      } };
    }
  }

  if (typeof method === 'string' && method.startsWith('notifications/')) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

async function main() {
  process.stderr.write(`aegis-evidence MCP server ready · ${TOOLS.length} tools · agent ${state.agentId}\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let reply;
    try {
      reply = await handle(JSON.parse(line));
    } catch (err) {
      reply = { jsonrpc: '2.0', id: null, error: { code: -32700, message: String(err.message || err) } };
    }
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
  }
}

// Run when executed directly or through a bin symlink (npx, node_modules/.bin, npm -g).
// A plain string comparison fails through a symlink, which is how every installed
// invocation reaches this file, so compare real paths.
const invokedDirectly = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(new URL(import.meta.url));
  } catch {
    return false;
  }
})();
if (invokedDirectly) await main();

export { handle, TOOLS, state };
