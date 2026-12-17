# AEGIS-Evidence Protocol (AEP) v0.1
**Release v0.3.1** - adds signed key rotation, RFC 3161 timestamp anchoring and the chain-directory CLIs. This project is a proof of concept / feasibility demonstration: AEP is evidence infrastructure, not a certification.

[![Spec](https://img.shields.io/badge/spec-AEP%20v0.1.0-d4af37?style=flat-square)](spec/AEP-v0.1.md)
[![License](https://img.shields.io/badge/license-MIT-d4af37?style=flat-square)](LICENSE)
[![Dependencies](https://img.shields.io/badge/dependencies-0%20%C2%B7%20Web%20Crypto%20native-2ea043?style=flat-square)](packages/core/aegis-receipt.mjs)
[![EU AI Act](https://img.shields.io/badge/Supports%20EU%20AI%20Act-Art.%2012%20%26%2014%20Record--Keeping%20Obligations-6f42c1?style=flat-square)](#compliance-mapping)
[![Live verifier](https://img.shields.io/badge/live%20verifier-zopair.github.io%2FAEGIS--Evidence-d4af37?style=flat-square)](https://zopair.github.io/AEGIS-Evidence/)
[![AEGIS-Evidence MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence/badges/score.svg)](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence)

**Cryptographic Execution Receipts & Deterministic State Integrity for AI Agents.**

AEP is a drop-in middleware and an open evidence standard: every tool call an AI agent makes can emit a
signed receipt, and those receipts chain together so that a single altered character anywhere in the
history breaks verification at that exact step. Receipts carry hashes, never payloads.

- Specification: [`spec/AEP-v0.1.md`](spec/AEP-v0.1.md)
- JSON Schema: [`schema/receipt.schema.json`](schema/receipt.schema.json)
- Live verifier and playground: **https://zopair.github.io/AEGIS-Evidence/**
- License: MIT © 2026 Aly Hussein Zopair

**Supports EU AI Act Art. 12 & 14 Record-Keeping Obligations** — automatically generated, tamper-evident
records of every agent event (Art. 12), independently verifiable by a human reviewer without vendor access (Art. 14).

---

## See it in action

[![AEGIS-Evidence promo: three gold seals chained by filaments of signed receipts](media/aegis-promo-poster.jpg)](media/aegis-promo-16x9.mp4)

A 10 second storyboard demo of signed receipts, the hash chain, key rotation and a tamper caught at step 2. Vertical cut for social: [`media/aegis-promo-9x16.mp4`](media/aegis-promo-9x16.mp4). Both cuts are also attached to the [v0.3.1 release](https://github.com/zopair/AEGIS-Evidence/releases/tag/v0.3.1).

### Independently verify the execution evidence

The promotional clip above is a storyboard. For a technical check, use the separate
[**browser-verifiable proof snapshot**](https://zopair.github.io/AEGIS-Evidence/proof/):
it loads an exported four-receipt chain and verifies its signatures and links locally
with Web Crypto. It is a fixed snapshot, not a live agent session; no backend or telemetry
is involved.

To reproduce fresh tool activity instead of inspecting that snapshot, run the real-fetch
adapter locally:

```bash
node integrations/mcp-fetch-browser-audit.mjs
```

This performs live HTTPS fetches, records signed receipts for the response metadata and
body hashes, then verifies the resulting chain. The browser adapter requires an existing
Playwright/Puppeteer page object; the standalone command exercises the fetch path only.

The Ollama walkthrough is a different demonstration: its tool executions and evidence
operations are real, but its model responses are scripted unless you configure a real
Ollama endpoint. See [the run notes](docs/OLLAMA-AUDIT-DEMO.md) before treating it as
a model-backed agent demonstration.

[Source: fetch/browser adapter](integrations/mcp-fetch-browser-audit.mjs) ·
[Proof page source](docs/proof/index.html) ·
[Ollama demo limitations](docs/OLLAMA-AUDIT-DEMO.md)

---

## The problem

An autonomous agent's audit trail is only as trustworthy as the store that holds it. Today that trail is a
log file: whoever can write to it can rewrite it, and nothing in the log proves that the agent actually ran
the tool it says it ran. When an agent moves money, files a document, emails a customer or calls an internal
API, the evidence of what happened is a mutable text line that the same system produced.

That gap now has a legal edge. The EU AI Act (Regulation (EU) 2024/1689) requires high-risk systems to keep
**automatically generated records** of events over their lifetime (Article 12), to be designed for
**human oversight** (Article 14) and for **accuracy and robustness** (Article 15). A log you can edit is weak
evidence for any of those obligations, and an auditor cannot tell a faithful log from a fabricated one.

AEP closes that gap at the smallest possible layer: the tool call itself.

## What a receipt proves

| Question an auditor asks | What AEP answers |
| --- | --- |
| Did agent `ops-desk-01` run `execute_payment`? | A receipt signed with that agent's ECDSA P-256 key names the tool. |
| Was the record changed after the fact? | Any change breaks the signature; the verifier names the step. |
| Was a step inserted, removed or reordered? | The chain link `prevReceiptHash` breaks at the edit point. |
| What data did the agent see and produce? | Only SHA-256 hashes are recorded — the payload never leaves the tool. |
| Can I verify it without your platform? | One JSON file, verified by a CLI or in a browser, offline. |

## Architecture

```
        your agent process                                        evidence
 ┌────────────────────────────────────────────────┐
 │                                                │
 │  model ──► tool call ──►  wrapTool(name, fn)   │
 │                              │                 │
 │        data in  ────────────►│ hash(input)     │
 │                              │ run the tool    │
 │        data out ◄────────────│ hash(output)    │
 │                              │ sign(body) ─┐   │
 │                              └─────────────┼───┘
 │                                            ▼
 │                    receipt N: { toolName, inputHash, outputHash,
 │                                 prevReceiptHash = H(N-1), signature }
 └────────────────────────────────────────────┬───┘
                                              │  chain.json  ·  #proof= link  ·  stdout
                                              ▼
                        ┌──────────────────────────────────────────┐
                        │  verifier — CLI · browser · CI job       │
                        │  recompute hashes → check every signature │
                        │  → walk the chain → VALID 4/4 or step 2 ✗ │
                        └──────────────────────────────────────────┘
```

The tool function keeps its signature and its return value. The receipt is the side effect.

## Quickstart

```js
const { privateKey, publicKey } = await generateAgentKeys();                              // 1 · ECDSA P-256, private key non-extractable
const signer = await createReceiptSigner({ agentId: 'ops-desk-01', privateKey, publicKey }); // 2 · one signer = one agent = one chain
const executePayment = wrapTool('execute_payment', executePaymentImpl, signer);            // 3 · every call now emits a signed receipt
```

Import from `packages/core/aegis-receipt.mjs`. Zero dependencies, Web Crypto only, runs unchanged in the
browser and in Node 20+.

## Command line

The library is the primary interface, but a chain can also be kept from a shell. Three small CLIs sit on top of
the same core, so a chain written by a script is byte-identical to one written in-process.

```bash
node bin/aegis-sign.mjs init --dir ./evidence --agent ops-desk-01
node bin/aegis-sign.mjs step --dir ./evidence --tool execute_payment \
  --input '{"amount":4200,"to":"northwind"}' --output '{"status":"sent"}'
node packages/verifier/verify-cli.mjs --dir ./evidence
```

A chain directory holds `chain.json`, the signing key (`agent-key.jwk`, mode 600), and — once you rotate — a
`manifest.json` that lists the chain files in order, plus `rotations.json` with the certificates that bridge
them.

### Rotating the key

Rotation is three artefacts, all checkable afterwards: a **rotation receipt** signed by the outgoing key and
appended to the end of the old chain, a **rotation certificate** that pins the head and sequence number it
hands over, and a **new chain file** that starts at that head under the new key.

```bash
node bin/aegis-rotate.mjs rotate --dir ./evidence --reason "90-day rotation"
node packages/verifier/verify-cli.mjs --dir ./evidence
```

```text
  chain.json             3 receipt(s)  steps 1-3
  chain-001.json         2 receipt(s)  steps 4-5
  step 3  VALID            aegis_key_rotation        b687108743ff1ff3…
  key rotated after step 3 · 90-day rotation
RESULT: VALID — 5/5 verified · chain head 5e4df0883f6de7d7…
```

The verifier walks the files in order, so the sequence number keeps counting across the boundary and a receipt
edited in either file is caught at its own step. `node bin/aegis-rotate.mjs check --dir ./evidence` re-verifies
the certificates on their own.

### RFC 3161 timestamps

Optional, and the only part of the repository that uses the network.

```bash
node bin/aegis-timestamp.mjs stamp --chain ./evidence/chain.json
```

The request is built as ASN.1 DER with no dependency. The reply's `messageImprint` is parsed out of the CMS
structure and compared with the head, which is what proves the token is about this chain. The CMS signature
itself needs X.509 path validation, so it is checked with `openssl ts -verify` when openssl is installed; when
it is not, the token is still saved, the imprint is still checked, and the script says the signature was not
verified instead of implying it was.

## MCP server

`bin/aegis-mcp-server.mjs` is a standalone Model Context Protocol server over stdio. Zero dependencies, no
install step, no network unless you ask for a timestamp. It signs MCP tool calls and verifies chains from the
client you already use.

| Tool | What it does |
| --- | --- |
| `aegis_sign_step` | signs one agent step and chains the receipt to the previous one; input and output are hashed, never stored |
| `aegis_verify_chain` | verifies every signature, every chain link and an optional `expectHead` anchor, and names the exact failing step |
| `aegis_anchor_head` | pins the current head outside the chain: append-only witness file, or a free RFC 3161 timestamp |

### Claude Desktop

Add this to `claude_desktop_config.json` (`~/Library/Application Support/Claude/` on macOS,
`%APPDATA%\Claude\` on Windows):

```json
{
  "mcpServers": {
    "aegis-evidence": {
      "command": "node",
      "args": ["/absolute/path/to/AEGIS-Evidence/bin/aegis-mcp-server.mjs"],
      "env": {
        "AEGIS_AGENT_ID": "ops-desk-01",
        "AEGIS_ANCHOR_FILE": "/absolute/path/to/witness.log"
      }
    }
  }
}
```

Restart Claude Desktop and the three tools appear in the tools menu.

**Two install forms, and which one works today:**

| Form | Works now? | Command |
| --- | --- | --- |
| npx from npm | yes, published | `npx -y -p @zopair/aegis-evidence aegis-mcp-server` |
| Direct local run from a clone | yes | `node /absolute/path/to/AEGIS-Evidence/bin/aegis-mcp-server.mjs` |

Published on npm as `@zopair/aegis-evidence` (0.3.1, `npm view @zopair/aegis-evidence version`). The `-p` flag
is required: the package ships two binaries (`aegis-mcp-server` and `aegis-verify`), and without `-p` npm cannot
tell which one you mean — `npx -y @zopair/aegis-evidence aegis-mcp-server` fails with "could not determine
executable to run".

### Cursor

`.cursor/mcp.json` in the project, or `~/.cursor/mcp.json` globally:

```json
{
  "mcpServers": {
    "aegis-evidence": {
      "command": "node",
      "args": ["/absolute/path/to/AEGIS-Evidence/bin/aegis-mcp-server.mjs"]
    }
  }
}
```

### Try it without a client

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | node bin/aegis-mcp-server.mjs
```

The real stdio transcript from a local run, including chain verification and a live RFC 3161 anchor, is in
[`docs/MCP-SERVER.md`](docs/MCP-SERVER.md). The server is listed on Glama:
<https://glama.ai/mcp/servers/zopair/AEGIS-Evidence>.

## Drop-in Integrations for Popular MCP Servers

Three adapters ship in `integrations/`. Each one wraps the tools an existing MCP server already exposes, so
the server keeps working and every call starts emitting a receipt. Each file runs standalone against a real
local target, so you can see the receipts before you wire anything.

| Adapter | Wraps | Real target the demo uses |
| --- | --- | --- |
| `integrations/mcp-filesystem-audit.mjs` | `read_file`, `write_file`, `list_directory` | a temp directory it creates, writes, reads and lists |
| `integrations/mcp-postgres-sqlite-audit.mjs` | `db_query`, `db_execute` | a real SQLite file created with `node:sqlite` |
| `integrations/mcp-fetch-browser-audit.mjs` | `fetch_url`, `browser_navigate` | live HTTPS fetches of example.com and the AEP proof page |
| `integrations/ollama-agent-audit.mjs` | `system_status_check`, `local_ledger_query` on a local model's tool calls | a stand-in that speaks Ollama's `/api/chat` shape — no model was run, see [`docs/OLLAMA-AUDIT-DEMO.md`](docs/OLLAMA-AUDIT-DEMO.md) |

```bash
node integrations/mcp-filesystem-audit.mjs
node integrations/mcp-postgres-sqlite-audit.mjs
node integrations/mcp-fetch-browser-audit.mjs
node integrations/ollama-agent-audit.mjs
```

Wiring one into a server you already run is two lines:

```js
import { aepFilesystemTools } from './integrations/mcp-filesystem-audit.mjs';

const { tools } = aepFilesystemTools(signer, { root: '/srv/workspace' });
server.tool('read_file', tools.read_file);
```

The database adapter takes any driver. Postgres with the `pg` package you already have:

```js
const { tools } = aepSqlTools(signer, {
  execute: (sql, params) => client.query(sql, params).then((r) => r.rows),
  engine: 'postgres',
});
```

The browser adapter takes a Playwright or Puppeteer page: `aepWebTools(signer, { page })`. Without a page
object `browser_navigate` refuses to run rather than pretend, and `fetch_url` still works on its own.

What lands in the receipt, per call: the tool name, the SHA-256 of the input, the SHA-256 of the output, and
the previous receipt's hash. File contents, SQL result rows and page bodies are hashed and never stored.

## Receipt anatomy

| Field | Type | Meaning |
| --- | --- | --- |
| `receiptId` | string | 16 random bytes, base64url (`aep_…`) |
| `agentId` | string | identity of the signing agent |
| `toolName` | string | the wrapped tool that ran |
| `seq` | integer | 1-based position in the chain |
| `inputHash` | string | SHA-256 of the canonical JSON input |
| `outputHash` | string | SHA-256 of the canonical JSON output (or the error) |
| `prevReceiptHash` | string | SHA-256 of the previous receipt body, or `GENESIS` |
| `timestamp` | string | ISO-8601 UTC, when the call started |
| `signature` | string | ECDSA P-256 / SHA-256 over the canonical body, raw `r‖s`, base64url |
| `compactProof` | string | gzip + base64url of the same body, for transport |

A four-call chain is about 4 KB of JSON. There is no payload in it to leak.

## Verify

```bash
node packages/verifier/verify-cli.mjs chain.json          # human-readable report
node packages/verifier/verify-cli.mjs chain.json --json   # machine-readable
```

```
AEGIS-Evidence · AEP v0.1 · receipt chain verifier
────────────────────────────────────────────────────────────────────────────
  receipts   : 4
  signer key : ECDSA P-256 / SHA-256 · thumbprint e95413b2d8e58a3d…
────────────────────────────────────────────────────────────────────────────
  step 1  VALID            read_ledger_balance        30548e9593da5cb7…
  step 2  VALID            draft_supplier_email       004a2657f4e55b4b…
  step 3  VALID            execute_payment            d8ef389109463df4…
  step 4  VALID            write_audit_note           14d20bdda8144327…
────────────────────────────────────────────────────────────────────────────
RESULT: VALID — 4/4 verified · chain head 14d20bdda8144327…
```

Change one character in step 2's `outputHash` and the same command prints:

```
  step 2  TAMPER DETECTED  draft_supplier_email  signature does not match the receipt body (fields changed after signing)
RESULT: INVALID — TAMPER DETECTED at step 2 (1/4 verified before the break)
```

Exit code `0` is VALID, `1` is TAMPER DETECTED, `2` is a usage or read error — so a CI job or a
pre-deployment gate can fail on evidence alone. `verifyChain()` is also exported as a module.

## Anchoring and key rotation

A bare chain cannot see its own tail being truncated, and a key that never changes is a key that can only
leak. Two modules close those gaps.

**Anchor the head** (`packages/core/anchor.mjs`):

```js
import { createFileAnchor, createRfc3161Anchor } from './packages/core/anchor.mjs';

const anchor = createFileAnchor({ path: '/var/aep/witness.log', label: 'ops-desk-01' });
const ref = await anchor.anchor(signer.head(), { note: 'before deploy' });
// later, from a copy of the chain: pass expectHead: ref.head to the verifier
```

`createRfc3161Anchor()` posts the head to a free RFC 3161 timestamp authority (default `freetsa.org`, no
account, no credential) and records the returned token. Both backends were run live on 2026-12-15: the file
anchor appended and verified, and the authority returned `granted: true` with a 957-byte token.

**Rotate the key without breaking the chain** (`packages/core/rotation.mjs`):

```js
const cert = await createRotationCertificate({ oldSigner, newPublicKey: next.publicKey, reason: '90-day rotation' });
const signer = await createRotatedSigner({ certificate: cert, privateKey: next.privateKey, publicKey: next.publicKey });
// signer.head() === cert.prevReceiptHash — same chain, new key
const result = await verifyChainWithRotation(receipts, cert.oldPublicKeyJwk, [cert]);
```

The certificate is signed by the outgoing key and pins the head and sequence number it hands over. A key
change with no certificate, or with a certificate that does not verify, fails exactly like a forgery.

## AEP versus traditional logging

| Dimension | Traditional agent logging | AEP receipt chain |
| --- | --- | --- |
| Who can rewrite history | anyone with write access to the log store | nobody: editing a field breaks the signature, and every later link |
| Proof the tool ran | the transcript says so | ECDSA signature over hashes of the real input and output |
| Data exposure | prompts and payloads copied into the log | hashes only; no payload retention |
| Locating an alteration | search and hope | verifier reports the exact step |
| Verification | needs the log platform and its credentials | one file, a CLI or a browser tab, offline |
| Storage per call | full payload | ~600 bytes |
| Insert / delete / reorder | invisible | breaks `prevReceiptHash` at the edit point |
| Vendor lock-in | per platform | open specification, MIT, zero dependencies |

## What AEP does not claim

Honesty is part of the design:

- It does not prove the tool's **output was correct**, only that this input produced this output under this tool name.
- It does not **prevent** an agent from acting. It makes the action auditable afterwards.
- **Key custody is the root of trust.** A stolen signing key forges receipts; rotate and anchor keys accordingly.
- **Timestamps are the agent's clock**, not attested time. `createRfc3161Anchor()` pins the head with a free third-party timestamp. Since v0.3.1 the token's CMS signature is checked with `openssl ts -verify` when openssl is installed; when it is not, the token is still saved, the imprint is still checked, and the script says plainly that the signature was not verified.
- **Truncating the tail** of a chain is invisible to a bare verifier — pass an expected head hash (`--expect-head`) or store the head out of band. See §13 of the spec.
- **A receipt proves integrity, not confidentiality.** `inputHash` is an unkeyed SHA-256, so a low-entropy
  input (a boolean flag, a small amount to a known supplier) can be recovered by hashing guesses. `wrapTool`
  takes an opt-in per-receipt salt (`createReceiptSigner({ saltInputs: true })`): the salt travels inside the
  signed body, so the verifier stays offline while precomputation dies. For inputs that must stay secret from
  anyone holding the chain, use a keyed commitment instead — that gives up keyless verification.
- Failed tool calls emit a receipt whose `outputHash` covers the error message; stack traces are not recorded.
- Key rotation ships in `packages/core/rotation.mjs` (see above). Revocation lists and multi-signer quorums are v0.2 topics.

## Roadmap (v0.2)

The rotation and anchoring modules arrived in v0.2.0; v0.3.1 added command-line timestamping and rotation across chain files. The rest are still plans. The receipt shape
is designed to take an additional signature set without breaking chains that already exist.

| Item | Why it matters | State |
| --- | --- | --- |
| RFC 3161 external timestamp anchoring | receipts carry the agent's own clock. A timestamp authority makes "when" provable by a third party, not just asserted by the agent | module in v0.2.0 (`packages/core/anchor.mjs`); CLI timestamping in v0.3.1 |
| Multi-signer quorums | one key per agent is a single point of trust. Requiring k-of-n signatures means one stolen key is not enough to forge evidence | planned |
| Hybrid post-quantum signatures (ML-DSA) | evidence has a long life, and harvest-now-forge-later applies to it. Dual signatures keep today's chains verifiable while tomorrow's stay safe | research |
| Key rotation and revocation | a v0.1 chain pins one key for its whole length. Rotation needs a signed hand-off between keys, and revocation needs somewhere to look | rotation in v0.2.0 (`packages/core/rotation.mjs`), rotation across chain files in v0.3.1; revocation planned |

## Repository layout

```
AEGIS-Evidence/
├── README.md
├── LICENSE                       MIT, 2026, Aly Hussein Zopair
├── spec/AEP-v0.1.md              normative specification
├── schema/receipt.schema.json    JSON Schema, Draft 2020-12
├── bin/                          aegis-mcp-server.mjs — standalone stdio MCP server (zero deps)
├── packages/core/                aegis-receipt.mjs — wrapTool, signer, hashing
│                                 anchor.mjs — file + RFC 3161 head anchoring
│                                 rotation.mjs — key rotation inside one chain
├── packages/verifier/            verify-cli.mjs — CLI + verifyChain() module
├── integrations/                 mcp-middleware-example.mjs — MCP server with AEP middleware
├── docs/                         index.html — public verifier & playground
│   ├── MCP-SERVER.md             MCP server setup + real stdio transcript
│   ├── GLAMA-LISTING.md          listing material for the glama.ai MCP directory
│   └── ci-template.yml           CI pipeline template (see below)
└── tests/                        e2e-audit.test.mjs · e2e-anchor-rotation.test.mjs · browser-audit.test.mjs
```

## Tests

```bash
node tests/e2e-audit.test.mjs            # chain, tamper detection, CLI, zero-leakage
node tests/e2e-anchor-rotation.test.mjs  # anchoring, key rotation, forged hand-offs
node tests/browser-audit.test.mjs   # docs/index.html in headless Chromium (needs Chrome)
```

Both run locally with nothing but Node 20+ (the browser test also needs a Chrome binary). No network, no
test framework, no install step.

**CI:** `docs/ci-template.yml` is the GitHub Actions pipeline. It is stored as a template because the
maintainer's token is not permitted to write `.github/workflows/*`. Copy it into place to activate it:

```bash
mkdir -p .github/workflows && cp docs/ci-template.yml .github/workflows/aegis-ci.yml
```

## Compliance mapping

AEP is evidence infrastructure, not a certification. Used as designed it produces the kind of artefact these
frameworks ask for. **Supports EU AI Act Art. 12 & 14 Record-Keeping Obligations.**

| Framework | Clause | How AEP helps |
| --- | --- | --- |
| EU AI Act | Art. 12 — record-keeping | automatic, per-event, tamper-evident records retained over the system lifetime |
| EU AI Act | Art. 14 — human oversight | a reviewer can verify independently what the agent did, before or after an incident |
| EU AI Act | Art. 15 — accuracy & robustness | detects silent drift or corruption between recorded and replayed state |
| ISO/IEC 42001 | A.6 — AI system life cycle | traceable execution evidence for internal audit |
| SOC 2 | CC7 — system operations | tamper-evident logs for change and incident review |

## Author

Architect and originator: **Aly Hussein Zopair** — [github.com/zopair](https://github.com/zopair)

MIT License. Use it, fork it, ship it.
