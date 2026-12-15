# AEGIS-Evidence Protocol — AEP v0.1

**Cryptographic Execution Receipts & Deterministic State Integrity for AI Agents**

| | |
| --- | --- |
| Status | Draft, v0.1 |
| Date | 2026-12-15 |
| Architect | Aly Hussein Zopair ([github.com/zopair](https://github.com/zopair)) |
| License | MIT |
| Reference implementation | [`packages/core/aegis-receipt.mjs`](../packages/core/aegis-receipt.mjs) |

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are to be interpreted as described in RFC 2119.

---

## 1. Scope

AEP defines a receipt: a signed, hash-only record of a single tool invocation by an AI agent, and a chain
rule that binds receipts into an ordered, tamper-evident series.

AEP does not define transport, storage, key distribution, agent identity proofing or timestamping. Those are
deployment concerns (§13, §15).

## 2. Terminology

- **Agent** — the software actor that calls tools. It holds an ECDSA P-256 signing key.
- **Tool** — a function with side effects or data access that an agent may invoke.
- **Receipt** — the object defined in §3.
- **Chain** — an ordered sequence of receipts from one agent, linked by `prevReceiptHash` (§7).
- **Body** — the eight signed fields of a receipt (§3.1). Everything except `signature` and `compactProof`.
- **Receipt hash** — `SHA-256` of the canonical serialization of a body (§6), lowercase hex.
- **Verifier** — any implementation of §9.

## 3. The receipt object

A receipt is a JSON object with exactly the following members. Additional members MUST NOT be present in
v0.1; consumers MUST reject unknown members.

### 3.1 Signed body

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `receiptId` | string | yes | Unique identifier. `aep_` followed by the base64url encoding of 16 random bytes (26 characters total). MUST be unique per receipt; a repeated id in one chain is a defect. |
| `agentId` | string | yes | Identity of the signing agent, e.g. `ops-desk-01` or `agent:ops-desk-01`. Non-empty. |
| `toolName` | string | yes | Name of the wrapped tool, exactly as registered. Non-empty. |
| `seq` | integer | yes | 1-based position in the chain. Receipt `n` MUST have `seq = n`. |
| `inputHash` | string | yes | 64 lowercase hex characters: SHA-256 of the canonical input (§6). |
| `outputHash` | string | yes | 64 lowercase hex characters: SHA-256 of the canonical output, or of the error object when the call failed (§8.3). |
| `prevReceiptHash` | string | yes | The previous receipt's hash (§7), or the literal `GENESIS` for `seq = 1`. |
| `timestamp` | string | yes | ISO-8601 UTC instant with millisecond precision, when the call started, e.g. `2026-12-15T19:04:11.412Z`. |

Optional field: `inputSalt` — 16 random bytes as lowercase hex, present only when the producer salts input
hashes (§13). It is part of the signed body whenever it is present.

### 3.2 Signature and proof

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `signature` | string | yes | ECDSA P-256 / SHA-256 over the canonical body bytes (§6), raw `r‖s` (64 bytes), base64url without padding (86 characters). |
| `compactProof` | string | yes | gzip of the canonical body bytes, base64url without padding (§8). |

### 3.3 Example

```json
{
  "receiptId": "aep_q3JhbWJsZWRfZXZpZGVuY2U",
  "agentId": "agent:ops-desk-01",
  "toolName": "execute_payment",
  "seq": 3,
  "inputHash": "9f2c41d0b1c0f0a7d0f5c4b3a2918e7d6c5b4a39281706f5e4d3c2b1a0918273",
  "outputHash": "d8ef389109463df4a6b0e5c1d2f3a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5",
  "prevReceiptHash": "004a2657f4e55b4b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d",
  "timestamp": "2026-12-15T19:04:12.031Z",
  "signature": "MEUCIQDf…86chars…",
  "compactProof": "H4sIAAAAAAAAA63WbWvbSBSF8e…"
}
```

## 4. Canonical serialization

Every hash and every signature in AEP is computed over a **canonical byte string**. Two implementations MUST
produce identical bytes for identical values.

1. Encode as UTF-8. No BOM.
2. Object members are sorted by key, comparing UTF-16 code units (JavaScript `Array.prototype.sort()` on the
   key strings). No duplicate keys.
3. No insignificant whitespace: no spaces after `:` or `,`, no newlines.
4. Strings use JSON escaping exactly as `JSON.stringify` produces it.
5. Numbers use JSON number syntax; AEP bodies contain only `seq` as a number. Implementations MUST NOT emit
   `1.0` for `1`.
6. Members whose value is `undefined` are omitted. `null` is preserved as `null`.
7. Arrays preserve order.

The reference implementation exposes this as `canonical(value)` and it MUST be used for inputs, outputs and
bodies alike. A receipt body is canonicalized as an object with exactly the eight fields of §3.1, in the same
form whether it is being signed or verified.

## 5. Hashing

- Algorithm: SHA-256.
- Input: the canonical bytes of the value.
- Output: 64 lowercase hexadecimal characters.
- Inputs and outputs of a tool are hashed as the argument list (`[arg]` for one argument, `[...args]`
  otherwise) and as the returned value respectively.

Hashes are one-way. AEP deliberately records no payload, so a receipt cannot leak what the agent read,
wrote, or said.

## 6. Signing

- Curve: NIST P-256 (`prime256v1`, `secp256r1`).
- Hash: SHA-256.
- Signature encoding: raw `r‖s`, 32 bytes each, concatenated (64 bytes), encoded base64url without padding.
  This is the byte layout produced by the Web Crypto API; DER-encoded signatures MUST be converted.
- The signed message is the canonical body bytes (§4), **not** a hash of them and not the whole receipt.
- The public key is published as a JWK (`{"kty":"EC","crv":"P-256","x":…,"y":…}`). Private keys SHOULD be
  non-extractable where the platform supports it.

## 7. Chain construction

For a chain of receipts `r1 … rn`:

- `r1.prevReceiptHash` MUST be the literal `GENESIS`.
- For `n > 1`, `rn.prevReceiptHash` MUST equal the receipt hash of `r(n-1)`.
- `rn.seq` MUST equal `n`.
- Receipt hash: `H(r) = SHA-256(canonical(body(r)))`, lowercase hex.

The chain head is `H(rn)`. Consequence: altering any field of any receipt invalidates that receipt's
signature **and** breaks the link in the next receipt, so an edit is detectable even by a verifier that does
not hold the public key of the signer for that step.

## 8. Receipt emission rules

1. **One receipt per call.** Every invocation of a wrapped tool emits exactly one receipt, whether it
   succeeds or fails.
2. **Before and after.** `inputHash` is computed before the tool runs; `outputHash` after it returns.
3. **Ordering.** Receipts are appended in call order. Concurrent calls MUST be serialized, or assigned a
   deterministic order, before appending — otherwise `seq` and `prevReceiptHash` are ambiguous.
4. **Failures.** When the tool throws, the receipt is emitted with `outputHash = SHA-256(canonical({error:
   message}))` and the original error is re-thrown to the caller. The receipt records that the call failed
   without recording the stack.
5. **No payloads.** Implementations MUST NOT add the tool's arguments, results, prompts or model output to a
   receipt.

## 9. Verification algorithm

A verifier MUST process receipts in chain order and MUST stop at the first failure.

For each receipt `ri` at position `i` (1-based):

1. **Shape.** All fields of §3.1 and §3.2 present; `seq` an integer, the rest strings.
2. **Sequence.** `ri.seq == i`. Otherwise: `out-of-sequence receipt`.
3. **Signature.** Recompute `canonical(body(ri))` and verify `ri.signature` against the signer's public key.
   Otherwise: `signature does not match the receipt body (fields changed after signing)`.
4. **Compact proof.** Decode `ri.compactProof` (base64url → gunzip) and require the result to equal
   `canonical(body(ri))` byte for byte. Otherwise: `compactProof does not match the receipt body`.
5. **Chain link.** Require `ri.prevReceiptHash == H(r(i-1))`, with `H(r0) = "GENESIS"`. Otherwise:
   `chain break: prevReceiptHash does not match the previous receipt`.
6. **Advance.** `H(ri) = SHA-256(canonical(body(ri)))`.

If every receipt passes, the chain is **VALID** with `n/n verified` and the head is `H(rn)`. If a receipt
fails, the result is **INVALID**, and the verifier reports the 1-based index of the failing receipt as the
position of the alteration.

A verifier MUST NOT continue past a failure: later receipts cannot be trusted once a link is broken.

### 9.1 Anchoring the head (truncation)

A bare chain cannot prove that nothing was removed from its **end** — a truncated chain is still internally
consistent. To detect truncation, the verifier compares the computed head against an anchor it obtained out
of band (a published hash, a signed manifest, an append-only store, a transparency log):

```
node packages/verifier/verify-cli.mjs chain.json --expect-head <64-hex>
```

A mismatch MUST be reported as `chain truncated or extended: head does not match the anchored head`.
Removal of a receipt from the **middle** or **start** is always detectable without an anchor, because `seq`
and `prevReceiptHash` break.

## 10. Chain document (transport form)

A single JSON file carrying a chain for exchange:

```json
{
  "aep": "AEP/0.1",
  "agentId": "agent:ops-desk-01",
  "exportedAt": "2026-12-15T19:05:00.000Z",
  "publicKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" },
  "receipts": [ … ]
}
```

`aep`, `publicKey` and `receipts` are required. A verifier MAY also accept a bare array of receipts when the
public key is supplied separately.

## 11. Proof links

A chain document MAY be shared as a URL fragment so a third party can verify it without a server:

```
<page>#proof=<base64url(gzip(canonical(chainDocument)))>
```

The fragment is never sent to a server by a browser. The receiving page decodes it, verifies locally, and
MUST display the verdict without contacting any third party.

## 12. Failure report format

Implementations SHOULD return, per receipt: `step`, `status` (`VALID` | `TAMPER DETECTED`), `reason`,
`toolName`, and the chain hash when valid; plus chain-level `valid`, `verified`, `total`, `tamperedAt`
(1-based index or `null`) and `head`. Exit codes for CLI implementations: `0` VALID, `1` TAMPER DETECTED,
`2` usage or I/O error.

## 13. Security considerations

**What AEP detects.** Post-hoc modification of any signed field; insertion, deletion or reordering of
receipts inside a chain; substitution of a receipt from another agent's chain; a chain presented with the
wrong public key; a `compactProof` that disagrees with the signed fields.

**What AEP does not detect.** A tool that lies about what it did while returning consistent hashes; a
compromised signing key; a truncation of the tail without an anchor (§9.1); collusion by the agent operator
who controls both the tool and the key; false timestamps.

**Key custody is the root of trust.** Receipts are only as strong as the private key. Recommended: one key
per agent instance, private key non-extractable, public keys published and pinned, rotation with overlapping
validity, and head hashes anchored somewhere the agent cannot write.

**Privacy, and the limits of an unkeyed hash.** Only hashes are recorded, and `inputHash` is an unkeyed
SHA-256 over the canonical input. That is deliberate: any third party can recompute it offline with no shared
secret, which is what makes keyless verification possible. The cost is real and must be stated plainly: for a
low-entropy input — a boolean flag, a status word, a small amount paid to a known supplier — anyone holding the
receipt can hash a few thousand guesses and recover the input. A receipt proves **integrity of the record, not
confidentiality of the input**; when the argument space is small, treat the hash as recoverable.

**Per-receipt input salt (optional, `inputSalt`).** A producer MAY include an optional `inputSalt` field in the
signed body: 16 random bytes, lowercase hex. When present, `inputHash` is
`SHA-256(canonical({ inputSalt, input }))` instead of `SHA-256(canonical(input))`. The salt travels inside the
signed body, so the verifier stays fully offline and needs no secret, while precomputation dies: a guess table
built for one receipt is useless for the next, and confirming a guess costs fresh work per receipt. The field is
optional and unsigned when absent, so receipts without it verify exactly as before. Stripping a salt from a
receipt breaks its signature like any other edit.

The salt is not a substitute for a keyed commitment. Where the input must stay secret from everyone who holds
the chain, the right primitive is a keyed commitment (HMAC or a keyed hash), which gives up keyless
verification — a separate mode, not this one.

**Denial of service.** Verification cost is linear in chain length; very long chains SHOULD be split into
segments with anchored heads.

## 14. Conformance

- **Level 1 — Emitter.** Produces receipts that satisfy §3–§8 and verify under §9.
- **Level 2 — Verifier.** Implements §9 exactly, including stop-at-first-failure and positional reporting.
- **Level 3 — Anchored.** Additionally supports head anchoring (§9.1) and publishes heads.

The reference implementation in this repository is Level 3 for single-agent chains.

## 15. Versioning

The version string `AEP/0.1` appears in chain documents. Additive, backward-compatible changes increment the
minor version; any change to canonicalization, hashing, signing or the field set increments the major
version, and verifiers MUST reject receipts whose declared version they do not implement.

## 16. Reference implementation

| Path | Purpose |
| --- | --- |
| `packages/core/aegis-receipt.mjs` | `generateAgentKeys`, `createReceiptSigner`, `wrapTool`, `canonical`, `sha256Hex`, `packProof`, `unpackProof` — zero dependencies, Web Crypto, browser and Node 20+ |
| `packages/verifier/verify-cli.mjs` | `verifyChain()` module and the CLI |
| `integrations/mcp-middleware-example.mjs` | AEP as middleware over MCP tool calls |
| `docs/index.html` | browser verifier and playground, `#proof=` links, no backend |

## 17. License

MIT © 2026 Aly Hussein Zopair.
