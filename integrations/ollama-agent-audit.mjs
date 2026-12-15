#!/usr/bin/env node
/*!
 * AEGIS-Evidence + a local Ollama model: signed receipts for every tool call.
 *
 * WHAT THIS IS
 * A standard adapter for Ollama's /api/chat shape. It runs a tool-calling loop
 * against a local model, executes the tools the model asks for through wrapTool,
 * and emits one signed receipt per tool call. Conversation text and raw tool
 * payloads stay in the loop and never enter a receipt; a receipt carries the tool
 * name, the SHA-256 of the input and of the output, and the previous receipt's hash.
 *
 * IMPORTANT — WHAT WAS ACTUALLY RUN
 * No language model was run for the recorded demo. Ollama is not installed in the
 * environment where this file was tested, so the demo below starts a small local
 * HTTP server that speaks Ollama's /api/chat response shape and returns scripted
 * tool calls. That server is a stand-in for the model, and every line of its output
 * says so. The receipts, the chain, the anchor and the verification are real: they
 * are produced by the real AEGIS code over the real tool executions.
 *
 *   node integrations/ollama-agent-audit.mjs                     # demo against the local stand-in
 *   OLLAMA_BASE_URL=http://localhost:11434 node integrations/ollama-agent-audit.mjs --model llama3.2
 *
 * With OLLAMA_BASE_URL set and a real model pulled, the same code talks to the model
 * and nothing else changes. That path has NOT been run here.
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { loadavg, uptime, freemem, totalmem, hostname } from 'node:os';
import path from 'node:path';

import {
  canonical, createReceiptSigner, generateAgentKeys, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { createFileAnchor } from '../packages/core/anchor.mjs';
import { verifyChain } from '../packages/verifier/verify-cli.mjs';

const PROOF_BASE = 'https://zopair.github.io/AEGIS-Evidence/';

/* --------------------------------- tools --------------------------------- */

/** Real system readings from the machine this runs on. */
function systemStatusCheck() {
  return {
    host: hostname(),
    load1: Number(loadavg()[0].toFixed(2)),
    uptimeSeconds: Math.round(uptime()),
    memoryUsedPct: Number((((totalmem() - freemem()) / totalmem()) * 100).toFixed(1)),
  };
}

/** Real query against a real JSON ledger file on disk. */
async function localLedgerQuery({ ledgerPath, account }) {
  const raw = await readFile(ledgerPath, 'utf8');
  const ledger = JSON.parse(raw);
  const rows = (ledger.accounts || []).filter((a) => a.account === account);
  if (!rows.length) return { account, found: false, balance: null, currency: ledger.currency || null };
  return { account, found: true, balance: rows[0].balance, currency: ledger.currency || null };
}

/** Wrap both tools so each call signs a receipt chained to the last. */
function aepOllamaTools(signer, { ledgerPath }) {
  return {
    system_status_check: wrapTool('system_status_check', async () => systemStatusCheck(), signer),
    local_ledger_query: wrapTool('local_ledger_query', async (args) => localLedgerQuery({ ledgerPath, ...args }), signer),
  };
}

const TOOL_SPECS = [
  {
    type: 'function',
    function: {
      name: 'system_status_check',
      description: 'Read load, uptime and memory use from the local machine.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'local_ledger_query',
      description: 'Look up the balance of one account in the local ledger file.',
      parameters: {
        type: 'object',
        properties: { account: { type: 'string', description: 'Account id, e.g. ops-main' } },
        required: ['account'],
      },
    },
  },
];

/* ---------------------------- the agent loop ---------------------------- */

/**
 * Drive Ollama's /api/chat tool-calling loop. Every tool the model asks for runs
 * through the wrapped tool, so it is signed before the loop continues.
 */
export async function runOllamaAgent({ baseUrl, model, goal, tools, signer, maxSteps = 6, log = () => {} }) {
  const messages = [
    { role: 'system', content: 'You are an operations agent. Use the provided tools when they answer the question.' },
    { role: 'user', content: goal },
  ];

  for (let step = 1; step <= maxSteps; step += 1) {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages, tools: TOOL_SPECS, stream: false }),
    });
    if (!res.ok) throw new Error(`ollama /api/chat responded ${res.status}`);
    const data = await res.json();
    const message = data.message || {};
    messages.push(message);

    const calls = message.tool_calls || [];
    log(`step ${step}: assistant returned ${calls.length} tool call(s)`);
    if (!calls.length) {
      return { answer: message.content || '', messages, steps: step };
    }

    for (const call of calls) {
      const name = call.function && call.function.name;
      const args = (call.function && call.function.arguments) || {};
      const fn = tools[name];
      if (!fn) {
        messages.push({ role: 'tool', content: JSON.stringify({ error: `unknown tool ${name}` }) });
        continue;
      }
      const output = await fn(args);
      // The model sees the result; the receipt only carries its hash.
      messages.push({ role: 'tool', name, content: JSON.stringify(output) });
      log(`step ${step}: ran ${name} -> receipt seq ${signer.chain.seq}`);
    }
  }
  return { answer: '(step limit reached)', messages, steps: maxSteps };
}

/* --------------------------- proof link helper --------------------------- */

export function proofUrl(chainDocument) {
  const packed = gzipSync(Buffer.from(canonical(chainDocument), 'utf8')).toString('base64url');
  return `${PROOF_BASE}#proof=${packed}`;
}

/* ------------------------------ stand-in ------------------------------ */

/**
 * A stand-in for the model, NOT a model. It answers /api/chat in Ollama's shape
 * with scripted tool calls, so the adapter can be tested without downloading
 * weights. Every response is marked as simulated.
 */
function startSimulatedOllama() {
  const script = [
    { tool_calls: [{ function: { name: 'system_status_check', arguments: {} } }] },
    { tool_calls: [{ function: { name: 'local_ledger_query', arguments: { account: 'ops-main' } } }] },
    { content: 'SIMULATED MODEL: the host is healthy and ops-main holds 128,450.75 EUR. No real model was run.' },
  ];
  let turn = 0;
  const server = createServer(async (req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'simulated-standin:latest', size: 0 }] }));
      return;
    }
    if (req.url === '/api/chat' && req.method === 'POST') {
      for await (const _ of req) { /* drain body */ }
      const reply = script[Math.min(turn, script.length - 1)];
      turn += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: 'simulated-standin:latest',
        created_at: new Date().toISOString(),
        message: { role: 'assistant', ...reply },
        done: true,
        simulated: true,
      }));
      return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/* --------------------------------- main --------------------------------- */

async function main() {
  const argv = process.argv.slice(2);
  const modelArg = argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : 'llama3.2';
  const realBase = process.env.OLLAMA_BASE_URL || null;

  const dir = await mkdtemp(path.join(tmpdir(), 'aep-ollama-'));
  const ledgerPath = path.join(dir, 'ledger.json');
  await writeFile(ledgerPath, JSON.stringify({
    currency: 'EUR',
    accounts: [
      { account: 'ops-main', balance: 128450.75 },
      { account: 'ops-reserve', balance: 42000.0 },
    ],
  }, null, 2));

  let baseUrl = realBase;
  let sim = null;
  if (!baseUrl) {
    sim = await startSimulatedOllama();
    baseUrl = `http://127.0.0.1:${sim.port}`;
  }

  const { privateKey, publicKey } = await generateAgentKeys();
  const signer = await createReceiptSigner({ agentId: 'agent:ollama-ops', privateKey, publicKey });
  const tools = aepOllamaTools(signer, { ledgerPath });

  console.log('=== AEGIS-Evidence · Ollama agent audit ===');
  console.log(sim
    ? 'MODEL: none. This run uses a local stand-in that speaks Ollama\'s /api/chat shape. No model was downloaded or executed.'
    : `MODEL: ${modelArg} at ${baseUrl} (a real model endpoint).`);
  console.log(`ledger: ${ledgerPath}`);
  console.log('');

  const goal = 'Check the machine status, then tell me the ops-main balance.';
  console.log(`goal: ${goal}\n`);

  const run = await runOllamaAgent({
    baseUrl, model: modelArg, goal, tools, signer,
    log: (line) => console.log(`  ${line}`),
  });

  console.log(`\nfinal answer: ${run.answer}`);
  console.log(`loop steps: ${run.steps} · tool calls signed: ${signer.receipts().length}`);

  console.log('\nreceipts (hashes only — no conversation text, no payloads):');
  for (const r of signer.receipts()) {
    console.log(`  seq ${r.seq}  ${r.toolName.padEnd(20)} input ${r.inputHash.slice(0, 16)}...  output ${r.outputHash.slice(0, 16)}...  prev ${r.prevReceiptHash === 'GENESIS' ? 'GENESIS' : r.prevReceiptHash.slice(0, 16) + '...'}`);
  }

  const result = await verifyChain(signer.receipts(), await signer.publicKeyJwk());
  console.log(`\nverify: valid=${result.valid} verified=${result.verified}/${result.total}`);
  for (const s of result.steps) console.log(`  step ${s.step}  ${s.status}  ${s.toolName}  ${s.reason}`);
  console.log(`head: ${result.head}`);

  const anchorPath = path.join(dir, 'witness.log');
  const anchor = createFileAnchor({ path: anchorPath, label: 'agent:ollama-ops' });
  const ref = await anchor.anchor(result.head, { note: 'ollama agent audit demo' });
  console.log(`\nanchor: ${ref.kind} -> ${ref.path} at ${ref.at}`);
  console.log(`witness line: ${JSON.stringify((await readFile(anchorPath, 'utf8')).trim())}`);

  const doc = {
    aep: 'AEP/0.1',
    agentId: signer.agentId,
    exportedAt: new Date().toISOString(),
    publicKey: await signer.publicKeyJwk(),
    receipts: signer.receipts(),
  };
  const chainPath = path.join(dir, 'chain.json');
  await writeFile(chainPath, JSON.stringify(doc, null, 2));
  console.log(`chain written: ${chainPath}`);

  const link = proofUrl(doc);
  console.log(`\nproof link (${link.length} chars):\n${link}`);

  if (sim) sim.server.close();
  process.exitCode = result.valid ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
