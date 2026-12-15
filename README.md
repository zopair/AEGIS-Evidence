# AEGIS-Evidence Protocol (AEP) v0.1

[![Spec](https://img.shields.io/badge/spec-AEP%20v0.1.0-d4af37?style=flat-square)](spec/AEP-v0.1.md)
[![License](https://img.shields.io/badge/license-MIT-d4af37?style=flat-square)](LICENSE)
[![Dependencies](https://img.shields.io/badge/dependencies-0%20%C2%B7%20Web%20Crypto%20native-2ea043?style=flat-square)](packages/core/aegis-receipt.mjs)
[![EU AI Act](https://img.shields.io/badge/EU%20AI%20Act-Art.%2012%20%26%2014%20ready-6f42c1?style=flat-square)](#compliance-mapping)
[![Live verifier](https://img.shields.io/badge/live%20verifier-zopair.github.io%2FAEGIS--Evidence-d4af37?style=flat-square)](https://zopair.github.io/AEGIS-Evidence/)

**Cryptographic Execution Receipts & Deterministic State Integrity for AI Agents.**

AEP is a drop-in middleware and an open evidence standard: every tool call an AI agent makes can emit a
signed receipt, and those receipts chain together so that a single altered character anywhere in the
history breaks verification at that exact step. Receipts carry hashes, never payloads.

- Specification: [`spec/AEP-v0.1.md`](spec/AEP-v0.1.md)
- JSON Schema: [`schema/receipt.schema.json`](schema/receipt.schema.json)
- Live verifier and playground: **https://zopair.github.io/AEGIS-Evidence/**
- License: MIT © 2026 Aly Hussein Zopair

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
- **Timestamps are the agent's clock**, not attested time. External timestamp anchoring (RFC 3161) is out of scope for v0.1.
- **Truncating the tail** of a chain is invisible to a bare verifier — pass an expected head hash (`--expect-head`) or store the head out of band. See §13 of the spec.
- Failed tool calls emit a receipt whose `outputHash` covers the error message; stack traces are not recorded.
- Key rotation, revocation lists and multi-signer quorums are v0.2 topics.

## Roadmap (v0.2)

Nothing in this table is implemented in v0.1. The receipt shape is designed to take an additional signature
set without breaking chains that already exist.

| Item | Why it matters | State |
| --- | --- | --- |
| RFC 3161 external timestamp anchoring | receipts carry the agent's own clock. A timestamp authority makes "when" provable by a third party, not just asserted by the agent | planned |
| Multi-signer quorums | one key per agent is a single point of trust. Requiring k-of-n signatures means one stolen key is not enough to forge evidence | planned |
| Hybrid post-quantum signatures (ML-DSA) | evidence has a long life, and harvest-now-forge-later applies to it. Dual signatures keep today's chains verifiable while tomorrow's stay safe | research |
| Key rotation and revocation | a v0.1 chain pins one key for its whole length. Rotation needs a signed hand-off between keys, and revocation needs somewhere to look | planned |

## Repository layout

```
AEGIS-Evidence/
├── README.md
├── LICENSE                       MIT, 2026, Aly Hussein Zopair
├── spec/AEP-v0.1.md              normative specification
├── schema/receipt.schema.json    JSON Schema, Draft 2020-12
├── packages/core/                aegis-receipt.mjs — wrapTool, signer, hashing (zero deps)
├── packages/verifier/            verify-cli.mjs — CLI + verifyChain() module
├── integrations/                 mcp-middleware-example.mjs — MCP server with AEP middleware
├── docs/                         index.html — public verifier & playground
│   └── ci-template.yml           CI pipeline template (see below)
└── tests/                        e2e-audit.test.mjs · browser-audit.test.mjs
```

## Tests

```bash
node tests/e2e-audit.test.mjs       # chain, tamper detection, CLI, zero-leakage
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
frameworks ask for:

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
