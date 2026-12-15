/*!
 * AEGIS-Evidence Protocol (AEP) v0.1 — headless browser audit of docs/index.html.
 * Loads the public verifier in Chrome over the DevTools protocol (no extra
 * packages): runs the demo agent, exports the chain, follows a #proof= link in
 * a fresh document, tampers with step 2, and asserts zero console errors.
 *
 *   node tests/browser-audit.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const HTTP_PORT = 8791;
const CDP_PORT = 9333;
const SHOT = '/downloads/aep-verifier-screenshot.png';
const SHOT_PROOF = '/downloads/aep-verifier-proof.png';

const CHROME_CANDIDATES = [
  process.env.CHROME,
  'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].filter(Boolean);

const chromeBin = CHROME_CANDIDATES.find((bin) => (bin.includes('/')
  ? existsSync(bin)
  : (process.env.PATH || '').split(':').some((dir) => existsSync(path.join(dir, bin)))));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json().catch(() => ({}));
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${url}`);
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    const listeners = [];
    let id = 0;
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { ok, fail } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) fail(new Error(JSON.stringify(msg.error))); else ok(msg.result);
      } else {
        for (const fn of listeners) fn(msg);
      }
    });
    ws.addEventListener('error', () => reject(new Error('websocket error')));
    ws.addEventListener('open', () => resolve({
      send(method, params = {}) {
        const mid = ++id;
        ws.send(JSON.stringify({ id: mid, method, params }));
        return new Promise((ok, fail) => pending.set(mid, { ok, fail }));
      },
      onEvent(fn) { listeners.push(fn); },
      close() { ws.close(); },
    }));
  });
}

test('docs/index.html: signing, export, #proof links and tamper detection in headless Chrome',
  { skip: !chromeBin && 'no Chrome binary found' }, async () => {
    const profile = await mkdtemp(path.join(tmpdir(), 'aep-chrome-'));
    const server = spawn('python3', ['-m', 'http.server', String(HTTP_PORT),
      '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
    const chrome = spawn(chromeBin, [
      '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
      '--hide-scrollbars', '--window-size=1440,1080',
      `--user-data-dir=${profile}`, `--remote-debugging-port=${CDP_PORT}`, 'about:blank',
    ], { stdio: 'ignore' });

    let client;
    try {
      await waitFor(`http://127.0.0.1:${HTTP_PORT}/docs/index.html`);
      const targets = await waitFor(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const page = targets.find((x) => x.type === 'page');
      assert.ok(page && page.webSocketDebuggerUrl, 'no debuggable page target');

      client = await connect(page.webSocketDebuggerUrl);

      const consoleErrors = [];
      client.onEvent((msg) => {
        if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
          consoleErrors.push(`${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          const d = msg.params.exceptionDetails;
          consoleErrors.push('exception: ' + (d.exception?.description || d.text));
        }
        if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
          consoleErrors.push('log: ' + msg.params.entry.text);
        }
      });

      await client.send('Runtime.enable');
      await client.send('Log.enable');
      await client.send('Page.enable');

      const evaluate = async (expression) => {
        const res = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
        return res.result.value;
      };

      const navigate = async (url) => {
        await client.send('Page.navigate', { url });
        const want = url.split('#')[0];
        const needHash = url.includes('#') ? url.slice(url.indexOf('#')).slice(0, 40) : null;
        for (let i = 0; i < 120; i += 1) {
          await sleep(100);
          try {
            const ready = await evaluate('document.readyState');
            const href = await evaluate('location.href');
            if (ready === 'complete' && href.split('#')[0] === want && (!needHash || href.includes(needHash))) {
              await sleep(250);
              return;
            }
          } catch { /* execution context swaps while navigating */ }
        }
        throw new Error(`page did not finish loading: ${url}`);
      };

      const base = `http://127.0.0.1:${HTTP_PORT}/docs/index.html`;
      await navigate(base);

      // 1. the verifier API boots
      assert.equal(await evaluate('typeof window.AEP.runDemo'), 'function', 'window.AEP missing');
      assert.equal(await evaluate('document.title.includes("AEP v0.1")'), true);

      // 2. demo agent: four signed receipts, chain verifies 4/4
      const demo = await evaluate('window.AEP.runDemo()');
      assert.equal(demo.valid, true, 'fresh chain must verify');
      assert.equal(demo.verified, 4);
      assert.equal(demo.total, 4);
      assert.equal(demo.receipts, 4);
      assert.match(demo.head, /^[0-9a-f]{64}$/);
      assert.equal(await evaluate('document.getElementById("receipt-rows").querySelectorAll("tr").length'), 4);

      // 3. export produces a well-formed chain document
      const exported = await evaluate('window.AEP.exportChain()');
      assert.ok(exported.length > 1500, 'exported chain too small');
      const doc = JSON.parse(exported);
      assert.equal(doc.aep, 'AEP/0.1');
      assert.equal(doc.receipts.length, 4);
      assert.equal(doc.publicKey.crv, 'P-256');

      // 4. a #proof= link verifies itself on a fresh page load: no backend, no paste
      const proofLink = await evaluate('window.AEP.proofUrl()');
      assert.ok(proofLink.includes('#proof='), 'proof link missing fragment');
      await navigate('about:blank');
      await navigate(proofLink);
      await evaluate('window.AEP.proofReady');
      const fromLink = await evaluate('window.AEP.getState()');
      assert.equal(fromLink.autoVerified, true, 'proof link should auto-verify');
      assert.equal(fromLink.valid, true);
      assert.equal(fromLink.verified, 4);
      assert.match(await evaluate('document.getElementById("proof-banner-text").textContent'), /VALID 4.of 4|VALID 4.4/);

      const shot2 = await client.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      await writeFile(SHOT_PROOF, Buffer.from(shot2.data, "base64"));

      // 5. one changed character in step 2 is caught at step 2
      await navigate(base);
      await evaluate('window.AEP.runDemo()');
      const tampered = await evaluate('window.AEP.tamperStep(2)');
      assert.equal(tampered.valid, false);
      assert.equal(tampered.tamperedAt, 2);
      assert.match(await evaluate('document.getElementById("play-result").textContent'), /TAMPER DETECTED at step 2/);

      // 6. screenshot for the record
      const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      await writeFile(SHOT, Buffer.from(shot.data, 'base64'));

      // 7. nothing printed an error anywhere along the way
      assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join(' | ')}`);

      console.log('\n--- headless Chromium ---');
      console.log(`  demo chain     : VALID ${demo.verified}/${demo.total} · head ${demo.head.slice(0, 16)}`);
      console.log(`  exported chain : ${exported.length} bytes · 4 receipts · P-256 key`);
      console.log(`  #proof link    : auto-verified ${fromLink.verified}/${fromLink.total} on a fresh page load`);
      console.log(`  tampered chain : TAMPER DETECTED at step ${tampered.tamperedAt}`);
      console.log(`  console errors : ${consoleErrors.length}`);
      console.log(`  screenshot     : ${SHOT}`);
    } finally {
      try { client?.close(); } catch { /* ignore */ }
      chrome.kill('SIGKILL');
      server.kill('SIGKILL');
    }
  });
