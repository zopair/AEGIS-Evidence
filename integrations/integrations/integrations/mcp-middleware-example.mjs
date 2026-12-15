#!/usr/bin/env node
/*!
 * AEGIS-Evidence — drop-in middleware example.
 *
 * Mounts aegis-receipt over a Model Context Protocol (MCP) server: every tool
 * call the model makes comes back with a signed, chained AEP receipt attached,
 * so the client can verify afterwards what the agent actually executed.
 * Zero dependencies — this file speaks MCP over stdio itself.
 *
 *   node integrations/mcp-middleware-example.mjs          # MCP server on stdio
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { createInterface } from 'node:readline';
import { createReceiptSigner, generateAgentKeys, wrapTool } from '../packages/core/aegis-receipt.mjs';

/* ------------------------- your agent's tools ------------------------- */

export const TOOLS = {
  read_invoice: {
    description: 'Read one invoice from the ledger.',
    inputSchema: { type: 'object', properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] },
    handler: async ({ invoiceId }) => ({ invoiceId, amount: 12_400, currency: 'EUR', status: 'approved' }),
  },
  post_payment: {
    description: 'Post an approved invoice for payment.',
    inputSchema: {
      type: 'object',
      properties: { invoiceId: { type: 'string' }, amount: { type: 'number' } },
      required: ['invoiceId', 'amount'],
    },
    handler: async ({ invoiceId, amount }) => ({ paymentId: `pay_${invoiceId}`, amount, settled: true }),
  },
  send_receipt_email: {
    description: 'Email the payment confirmation to the supplier.',
    inputSchema: { type: 'object', properties: { to: { type: 'string' }, paymentId: { type: 'string' } }, required: ['to', 'paymentId'] },
    handler: async ({ to, paymentId }) => ({ messageId: `msg_${paymentId}`, to, queued: true }),
  },
};

/* --------------------- AEP as a middleware layer --------------------- */

export async function createAepToolset({ agentId = 'mcp-agent:invoice-desk' } = {}) {
  const { privateKey, publicKey } = await generateAgentKeys();
  const signer = await createReceiptSigner({ agentId, privateKey, publicKey });
  const tools = {};
  for (const [name, def] of Object.entries(TOOLS)) {
    tools[name] = wrapTool(name, def.handler, signer); // <- the whole integration
  }
  return { signer, tools };
}

/* --------------------------- MCP transport --------------------------- */

const PROTOCOL_VERSION = '2024-11-05';

async function handle(message, { signer, tools }) {
  const { id, method, params } = message;

  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: 'aegis-evidence-mcp-example', version: '0.1.0' },
    } };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: Object.entries(TOOLS).map(([name, def]) => ({
      name, description: def.description, inputSchema: def.inputSchema,
    })) } };
  }

  if (method === 'tools/call') {
    const name = params?.name;
    if (!tools[name]) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool: ${name}` } };
    }
    const output = await tools[name](params?.arguments ?? {});
    const receipt = signer.receipts().at(-1);
    return { jsonrpc: '2.0', id, result: {
      content: [{ type: 'text', text: JSON.stringify(output) }],
      _meta: { aepReceipt: receipt, aepHead: signer.head(), aepAgent: signer.agentId },
    } };
  }

  if (method?.startsWith('notifications/')) return null; // notifications get no reply
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

async function main() {
  const toolset = await createAepToolset();
  process.stderr.write(`aegis-evidence: MCP server ready · agent ${toolset.signer.agentId} · receipts chained per call\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let reply;
    try {
      reply = await handle(JSON.parse(line), toolset);
    } catch (err) {
      reply = { jsonrpc: '2.0', id: null, error: { code: -32603, message: String(err?.message || err) } };
    }
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();

/* ---------------------------------------------------------------------
 * Using the same pattern with any tool-calling agent (no MCP needed):
 *
 *   const { signer, tools } = await createAepToolset();
 *   const result = await tools.read_invoice({ invoiceId: 'INV-2291' });
 *   await writeFile('chain.json', JSON.stringify({
 *     aep: 'AEP/0.1', publicKey: await signer.publicKeyJwk(), receipts: signer.receipts(),
 *   }));
 *
 * The tool signature never changes: wrapTool returns a function with the same
 * arguments and return value. The receipt is the side effect.
 * --------------------------------------------------------------------- */
