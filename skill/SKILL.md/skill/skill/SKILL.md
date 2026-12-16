---
name: AEGIS Evidence Receipts
description: Signs every agent tool call into a hash-chained, tamper-evident receipt file and verifies that file offline, naming the exact step where anything was altered.
summary: Give an agent an audit trail that nobody can quietly rewrite. Each tool call becomes a signed receipt chained to the one before it; one command re-checks every signature and every link, offline, and points at the exact step that broke.
version: 1.0.1
tags:
  - ai-agents
  - audit-trail
  - compliance
  - eu-ai-act
  - cryptography
  - provenance
keywords:
  - agent audit log
  - tamper-evident log
  - execution receipt
  - ECDSA signed record
  - EU AI Act article 12
  - hash chain
use_cases:
  - Prove which tool an agent ran, in which order, without storing the data it saw
  - Hand an auditor one file that verifies offline, with no access to your systems
  - Detect a silent edit, insertion, deletion or reorder in an agent's history
  - Keep evidence for EU AI Act Article 12 and 14 record-keeping and human oversight
  - Gate a deployment on intact evidence in CI
---

# AEGIS Evidence Receipts

An agent's audit trail is usually a log file. Whoever can write to it can rewrite it, and nothing in it proves
the agent actually ran the tool it claims. This skill fixes that at the smallest possible layer: the tool call.

Each call becomes a **receipt**: the tool name, a SHA-256 of the input, a SHA-256 of the output, the previous
receipt's hash, a timestamp and an ECDSA P-256 signature. Receipts chain together, so changing one character
anywhere breaks verification at that exact step. Inputs and outputs are hashed, never stored.

## What it does

- Signs one agent step into a receipt and chains it to the previous receipt
- Hashes inputs and outputs so the payloads never land in the evidence file
- Verifies a whole chain offline and names the step where a signature or a link failed
- Anchors the current head outside the chain, so a truncated tail cannot pass unnoticed
- Runs on Node.js 20 or newer with no dependencies, no network access and no account

## Requirements

- Node.js 20 or newer. Nothing else: no package install, no network, no account, no key server.
- A folder to keep the evidence in, for example `./aegis-evidence/` inside the user's project.

## How to run the scripts

Some agent runtimes execute each script on its own from a temporary file, so a script cannot rely on reading a
sibling file. Write the script you need to a temporary path first, then run it from there. Everything the script
needs is inside it, so it works either way.

```bash
# write scripts/aegis-sign.mjs to /tmp/aegis-sign.mjs, then:
node /tmp/aegis-sign.mjs init --dir ./aegis-evidence --agent ops-desk-01
```

Use one chain directory per agent. One agent, one key, one chain.

## Start a chain

```bash
node /tmp/aegis-sign.mjs init --dir ./aegis-evidence --agent ops-desk-01
```

```text
chain initialised for agent ops-desk-01
  chain : aegis-evidence/chain.json
  key   : aegis-evidence/agent-key.jwk (private, mode 600 - back it up, keep it off shared storage)
  key thumbprint: fc970cf527da7680...
```

This writes `chain.json` (agent id, public key, empty receipt list) and `agent-key.jwk` (the private signing
key, mode 600). The public key sits in `chain.json`, so anyone who receives the file can verify it with no
further input.

## Record a step

After a tool call you want on the record, sign it:

```bash
node /tmp/aegis-sign.mjs step --dir ./aegis-evidence \
  --tool execute_payment \
  --input '{"amount":4200,"to":"northwind"}' \
  --output '{"status":"sent","ref":"pmt_9931"}'
```

```text
step 3 signed  execute_payment          aep_9RFBs3ChAX2Djtyr0iECUA
  input  a676d25723b4963a...
  output e31f9e5de146f09e...
  head   c2d68d4f54af37ca...
```

Options:

| Option | Use it for |
| --- | --- |
| `--input <json>` / `--input @file.json` | the call's input; a literal JSON string or a path after `@` |
| `--output <json>` / `--output @file.json` | the call's output |
| `--error "<text>"` | a call that failed; the error text is hashed as the output |
| `--salt` | a low-entropy input such as a flag or a small amount; salts it before hashing |
| `--witness-file <path>` | append the new head to a witness log outside the chain |
| `--json` | machine-readable result for a script |

`--salt` matters when the input is guessable. A plain SHA-256 of `{"approved":true}` can be confirmed by
hashing that guess. The salt travels inside the signed body, so the verifier stays offline.

## Verify a chain

```bash
node /tmp/aegis-verify.mjs --dir ./aegis-evidence
```

```text
AEGIS-Evidence - AEP v0.1 - receipt chain verifier
------------------------------------------------------------------------
  source     : ./aegis-evidence/chain.json
  receipts   : 3
  signer key : ECDSA P-256 / SHA-256 - thumbprint fc970cf527da7680...
------------------------------------------------------------------------
  step 1  VALID            read_ledger_balance        540915c15d08a0c5...
  step 2  VALID            draft_supplier_email       84f2ab30d5701496...
  step 3  VALID            execute_payment            c2d68d4f54af37ca...
------------------------------------------------------------------------
RESULT: VALID - 3/3 verified - chain head c2d68d4f54af37ca...
```

Change one character in step 2's `outputHash` and the same command stops there:

```text
  step 1  VALID            read_ledger_balance        540915c15d08a0c5...
  step 2  TAMPER DETECTED  draft_supplier_email       signature does not match the receipt body (fields changed after signing)
RESULT: INVALID - TAMPER DETECTED at step 2 (1/3 verified before the break)
```

Exit codes: `0` VALID, `1` TAMPER DETECTED, `2` a usage or read error. A CI job can fail on the exit code
alone. Add `--json` for a machine-readable result or `--quiet` for a single line.

## Anchor the head

A bare chain cannot see its own tail being cut off. Pin the head somewhere the chain's owner does not
control, then check it later:

```bash
node /tmp/aegis-sign.mjs head --dir ./aegis-evidence
# ops-desk-01  receipts 3  head c2d68d4f54af37cace47c025ecb74594f59ceb40762af732dfd67c1567dfe322

node /tmp/aegis-verify.mjs --dir ./aegis-evidence --expect-head c2d68d4f54af37ca...
```

With `--expect-head`, a chain that lost its last receipts, or grew new ones after the anchor, reports:

```text
INVALID - chain truncated or extended: head does not match the anchored head
```

Copy the head into a ticket, an email, a commit message or a second system. `--witness-file` appends each
head to a plain text log as it is signed.

## What a receipt proves, and what it does not

It proves the tool named in the receipt was called with input hashing to `inputHash`, produced output hashing
to `outputHash`, by the holder of that key, at that position in the chain, and that nothing in the file was
changed afterwards.

It does not prove:

- that the output was correct, only that this input produced this output under this tool name
- that the agent was prevented from acting; it makes an action auditable afterwards
- that the clock is honest; the timestamp is the signing machine's clock
- that the payload is confidential; a hash of a low-entropy input can be guessed, so use `--salt`
- that the tail was not truncated, unless the head was anchored with `--expect-head`
- that a stolen key was not used; key custody is the root of trust

## Rules for the agent

- Sign a step after the tool call returns, using the input and output that were actually used. Do not
  reconstruct a step from memory or invent a receipt for a call that did not happen.
- Never write a payload into a receipt or into the witness log. Pass it as input and let the script hash it.
- Keep `agent-key.jwk` out of repositories, chat messages and shared drives. If it leaks, every receipt it
  signed is forgeable; start a new chain with a new key and record why.
- Keep one chain per agent. Two agents sharing a key destroys the value of both chains.
- Do not describe this output as a certification. It is evidence infrastructure, not a compliance badge.
- Verify before you hand a chain to a third party, and report the verifier's result as it printed.

## Known limitations

- One key per chain, with no revocation list and no multi-signer quorum in this version.
- Verification is offline and hash-based; it cannot prove the tool behaved correctly.
- Failed calls are recorded as the hash of their error text; stack traces are not kept.
- Timestamping by a third party is not part of this skill. The timestamp is the signing machine's clock.
- Rotation of a key inside a live chain is not included here; start a new chain instead.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `cannot read chain` | `--dir` points somewhere without a `chain.json`; run `init` first |
| `no public key` | the chain document was edited and `publicKey` was dropped; pass `--key` with the JWK |
| `out-of-sequence receipt` | a receipt was removed from the middle of the file |
| `chain break: prevReceiptHash` | a receipt was inserted, removed or reordered |
| exit code 2 | a usage error or an unreadable file; the message says which |


## Where to get the full packs

This skill covers the protocol end to end. Two paid packs add the paperwork and the lifecycle around it.

**Starter pack — $29.** The signer and the verifier, a Dockerfile and a CI workflow, plus the EU AI Act Article 12
evidence file and the ISO/IEC 42001 A.6 control map, ready to fill in.

https://zopair.gumroad.com/l/aegis-evidence-starter

**Enterprise pack — $149.** Everything in Starter, plus key rotation that keeps the history across a key change,
RFC 3161 timestamping of the chain head, the auditor handover material, a retention policy and a team licence.

https://zopair.gumroad.com/l/aegis-evidence-enterprise
