# AEGIS-Evidence — launch kit

Copy-paste material for announcing AEP v0.1. Every claim below is limited to what the repository actually
does today; the honest limits are repeated wherever they matter.

- Repository: <https://github.com/zopair/AEGIS-Evidence>
- Live verifier: <https://zopair.github.io/AEGIS-Evidence/>
- License: MIT, 2026, Aly Hussein Zopair

---

## 1. Pull request for "awesome" lists

Targets: `awesome-mcp-servers`, `awesome-ai-agents`, and similar agent-tooling lists.

### Entry line (add under the closest matching section)

```markdown
- [AEGIS-Evidence](https://github.com/zopair/AEGIS-Evidence) — Cryptographic execution receipts for AI agents: a zero-dependency `wrapTool()` middleware that signs and chains every tool call (ECDSA P-256, hashes only, no payloads), with a CLI verifier, an MCP middleware example and a browser verifier. MIT.
```

If the list wants a shorter form:

```markdown
- [AEGIS-Evidence](https://github.com/zopair/AEGIS-Evidence) — Signed, chained execution receipts for agent tool calls (AEP v0.1, zero dependencies, MIT).
```

### Pull request body

```markdown
### What this adds

[AEGIS-Evidence](https://github.com/zopair/AEGIS-Evidence) is an open specification and a small reference
implementation for **cryptographic execution receipts** for AI agents: every tool call can emit a signed
receipt, and the receipts chain, so a single altered character anywhere in the history breaks verification at
that exact step.

### Why it fits this list

- **Drop-in, not a framework.** One call wraps any existing tool: `wrapTool(name, fn, signer)`. The tool keeps
  its signature and return value; the receipt is the side effect.
- **MCP-ready.** `integrations/mcp-middleware-example.mjs` is a working zero-dependency MCP server over stdio
  where every `tools/call` result carries the signed receipt in `_meta`.
- **Zero dependencies.** `packages/core/aegis-receipt.mjs` is 188 lines, Web Crypto only, and runs unchanged in
  the browser and in Node 20+.
- **Verifiable offline.** `packages/verifier/verify-cli.mjs` checks the chain, the signatures and the chain
  links, names the first broken step, and exits non-zero so it can gate CI.
- **Public demo.** <https://zopair.github.io/AEGIS-Evidence/> verifies a chain in the browser, including via a
  `#proof=` link, with no backend and no telemetry.
- **License.** MIT.

### What it does not do

It does not judge whether a tool's output was correct, it does not prevent an agent from acting, and it does
not timestamp independently — receipts carry the agent's own clock. A stolen signing key can forge receipts.
A truncated tail is invisible to a bare verifier; the CLI supports `--expect-head` for anchoring. These limits
are documented in the README and in §13 of the spec.

### Checks

- `node tests/e2e-audit.test.mjs` — 10/10 passing (chain, tamper detection, CLI exit codes, zero payload leakage)
- `node tests/browser-audit.test.mjs` — headless Chromium, 0 console errors
- No runtime dependencies, no build step, no secrets.
```

---

## 2. Show HN

**Title (pick one, all under 80 characters):**

```
Show HN: Signed receipts that prove what an AI agent actually executed
```

```
Show HN: AEP – cryptographic audit trail for AI agents, zero dependencies
```

```
Show HN: Open protocol for tamper-evident AI agent tool calls
```

**Body:**

```
Agent logs are the weakest part of every agent deployment. They are plain text in a store the same system
can write to, so nothing in them proves the agent ran the tool it says it ran. When an agent moves money,
sends an email or calls an internal API, the evidence is a mutable log line.

AEP (AEGIS-Evidence Protocol v0.1) is a small open spec plus a reference implementation for the alternative:
a signed receipt per tool call.

The whole integration is three lines:

    const { privateKey, publicKey } = await generateAgentKeys();
    const signer = await createReceiptSigner({ agentId: 'ops-desk', privateKey, publicKey });
    const executePayment = wrapTool('execute_payment', executePaymentImpl, signer);

Each receipt carries the tool name, SHA-256 hashes of the input and output, the hash of the previous receipt,
a timestamp, an ECDSA P-256 signature and a gzip+base64url copy of the signed body. Payloads never enter the
receipt, so there is nothing to leak.

Because receipts chain, editing any field breaks that receipt's signature and every link after it. The
verifier stops at the first bad receipt and tells you the position:

    step 2  TAMPER DETECTED  draft_supplier_email  signature does not match the receipt body
    RESULT: INVALID — TAMPER DETECTED at step 2

Verification is a single file and runs anywhere: a CLI (`node verify-cli.mjs chain.json`, exit 1 on tamper,
so it gates CI), or in the browser at the demo page, including through a `#proof=` link that needs no backend.

What it is not: it does not prove a tool's output was correct, it does not stop an agent from acting, and the
timestamps are the agent's own clock, not attested time. Key custody is the root of trust — a stolen key
forges receipts. Truncating the tail of a chain is invisible unless you anchor the head hash, which the CLI
supports via `--expect-head`. All of that is written down rather than glossed over.

Why it might matter beyond curiosity: the EU AI Act requires high-risk systems to keep automatically generated
records over their lifetime (Art. 12) and to be designed for oversight (Art. 14) and robustness (Art. 15). A
log you can rewrite is weak evidence for any of those. A chain of signed hashes is a cheap place to start.

Zero dependencies, Web Crypto only, 188-line core, MIT. There is a working MCP middleware example (every
tools/call result carries the receipt in _meta) for anyone wiring this into an MCP server.

Repo: https://github.com/zopair/AEGIS-Evidence
Live verifier: https://zopair.github.io/AEGIS-Evidence/

I would particularly like criticism on two design choices: signing the canonical body rather than a digest of
it, and putting the compact proof (gzip of the same body) inside the receipt instead of shipping it beside it.
```

---

## 3. LinkedIn technical announcement

```
Most AI agent deployments cannot answer one basic audit question: prove what the agent actually did.

Their audit trail is a log file in a store the same system can write to. Anyone with write access can rewrite
history, and nothing in the log distinguishes a faithful record from a fabricated one. That gap now has a legal
edge: the EU AI Act asks high-risk systems to keep automatically generated records (Art. 12), design for human
oversight (Art. 14) and for accuracy and robustness (Art. 15). An editable log is weak evidence for all three.

So I published AEGIS-Evidence Protocol v0.1 (AEP), an open, MIT-licensed standard for cryptographic execution
receipts, with a reference implementation you can drop into an existing agent in three lines:

    const signer = await createReceiptSigner({ agentId, privateKey, publicKey });
    const executePayment = wrapTool('execute_payment', executePaymentImpl, signer);

What a receipt holds: the tool name, SHA-256 hashes of input and output, the hash of the previous receipt, a
timestamp, an ECDSA P-256 signature, and a compact gzip+base64url copy of the signed body. No payloads, so no
new place for data to leak. Receipts chain, so one altered character breaks verification at that exact step —
the verifier reports the position, not just "invalid".

It runs offline: a CLI verifier (exit code 1 on tamper, so it can gate a pipeline), a browser verifier at the
link below, and an MCP middleware example where every tools/call result carries its receipt.

The honest limits are in the README, not buried: it proves what ran, not whether the output was correct; key
custody is the root of trust; timestamps are the agent's clock; a truncated tail needs an anchored head hash
(the CLI supports --expect-head).

Zero dependencies. 188-line core. Web Crypto only. Browser and Node 20+.

Repository: https://github.com/zopair/AEGIS-Evidence
Live verifier: https://zopair.github.io/AEGIS-Evidence/
Spec: https://github.com/zopair/AEGIS-Evidence/blob/main/spec/AEP-v0.1.md

If you run agents in production, I would like your view on the part that matters most: where would you anchor
the chain head so an operator cannot quietly truncate it?

#AIAgents #AIGovernance #EUAIAct #MCP #CyberSecurity #OpenSource #Cryptography
```

---

## 4. Short reply you can paste when someone asks "why not just sign the logs?"

```
Signing a log line protects that line. It does not protect the sequence: you can delete line 4, or reorder
lines, and every remaining signature still verifies. AEP links each receipt to the hash of the previous one,
so deletion, insertion and reordering break the chain at the edit point, and the verifier names the step. The
gap that remains is truncation of the tail, which no local scheme can detect — that needs the head hash
anchored somewhere the agent cannot write, which is why the CLI takes --expect-head.
```

---

## 5. Before you post

- Confirm the live verifier responds: <https://zopair.github.io/AEGIS-Evidence/>
- Confirm the test output you quote is current: `node tests/e2e-audit.test.mjs`
- Do not describe AEP as "EU AI Act compliant" or "certified". It produces evidence that supports Art. 12, 14
  and 15 obligations; compliance is a property of the whole system, not of a library.
