#!/usr/bin/env node
/*!
 * Drop-in AEP receipts for an MCP fetch / browser server.
 *
 * Wraps the tools a web MCP server exposes, `fetch_url` and `browser_navigate`, so
 * every retrieval an agent performs emits a signed receipt. The receipt records the
 * URL, the status code and the SHA-256 of the body; the body itself never enters it.
 * That is what lets a reviewer prove which page the agent actually saw.
 *
 *   node integrations/mcp-fetch-browser-audit.mjs       # real fetch of a live URL
 *
 * Browser: pass a Playwright/Puppeteer page object you already have; the adapter calls
 * page.goto() and page.content() and is interface-only until you supply one.
 *
 * (c) 2026 Aly Hussein Zopair — MIT
 */

import { createHash } from 'node:crypto';

import {
  createReceiptSigner, generateAgentKeys, wrapTool,
} from '../packages/core/aegis-receipt.mjs';
import { verifyChain } from '../packages/verifier/verify-cli.mjs';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

export function aepWebTools(signer, { fetchImpl = globalThis.fetch, page = null } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('aepWebTools: a fetch implementation is required');

  const fetchUrl = wrapTool('fetch_url', async ({ url, method = 'GET' }) => {
    const res = await fetchImpl(url, { method, redirect: 'follow' });
    const body = await res.text();
    return {
      url, method, status: res.status, contentType: res.headers.get('content-type'),
      bytes: Buffer.byteLength(body), bodySha256: sha256(body),
    };
  }, signer);

  const browserNavigate = wrapTool('browser_navigate', async ({ url }) => {
    if (!page) throw new Error('browser_navigate needs a page object: aepWebTools(signer, { page })');
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    const html = await page.content();
    return {
      url: page.url(), requested: url, status: response ? response.status() : null,
      bytes: Buffer.byteLength(html), bodySha256: sha256(html),
    };
  }, signer);

  return { tools: { fetch_url: fetchUrl, browser_navigate: browserNavigate } };
}

async function main() {
  const { privateKey, publicKey } = await generateAgentKeys();
  const signer = await createReceiptSigner({ agentId: 'agent:web-audit', privateKey, publicKey });
  const { tools } = aepWebTools(signer, {});

  const targets = ['https://example.com/', 'https://zopair.github.io/AEGIS-Evidence/proof/'];
  for (const url of targets) {
    const out = await tools.fetch_url({ url });
    console.log(`fetch_url -> ${JSON.stringify(out)}`);
  }

  console.log('\nreceipts:');
  for (const r of signer.receipts()) {
    console.log(`  seq ${r.seq}  ${r.toolName.padEnd(10)} input ${r.inputHash.slice(0, 16)}...  output ${r.outputHash.slice(0, 16)}...`);
  }

  const result = await verifyChain(signer.receipts(), await signer.publicKeyJwk());
  console.log(`\nverify: valid=${result.valid} verified=${result.verified}/${result.total}`);
  for (const s of result.steps) console.log(`  step ${s.step}  ${s.status}  ${s.toolName}  ${s.reason}`);
  console.log(`head: ${result.head}`);
  console.log('\nbrowser_navigate is wired the same way and stays interface-only until a page object is passed');

  process.exitCode = result.valid ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
