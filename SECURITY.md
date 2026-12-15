# Security policy

AEGIS-Evidence is evidence infrastructure. If it can be made to accept a forged or altered chain, the
guarantee it exists to provide is gone. Reports about that class of problem are the most valuable thing you
can send.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x (AEP v0.1) | yes |
| anything older | no |

The protocol is at v0.1. Expect breaking changes only with a major version bump and a new specification
revision.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Preferred channel: GitHub's private vulnerability reporting on this repository —
[Security → Advisories → Report a vulnerability](https://github.com/zopair/AEGIS-Evidence/security/advisories/new).
That keeps the report private, gives us a place to work, and lets us publish an advisory with credit when a
fix ships.

If you cannot use advisories, open a minimal public issue that says only "security report, please contact me"
with no details, and the maintainer will open a private channel with you.

Founder and maintainer: **Aly Hussein Zopair** — [github.com/zopair](https://github.com/zopair).

Please include: affected file and version, what an attacker gains, the smallest reproduction you have, and
whether you intend to publish. Do not send signing keys, tokens or personal data.

What to expect: an acknowledgement within 7 days, an assessment within 14, and a fix or a documented decision
within 90 days for confirmed issues. We will credit you in the advisory unless you ask us not to.

## Cryptographic scope

These are the primitives the protocol depends on. A break here is a protocol-level issue, not a bug:

| Component | Choice |
| --- | --- |
| Signature | ECDSA over NIST P-256 (`secp256r1`), SHA-256 digest, raw `r‖s` (64 bytes), base64url without padding |
| Hashing | SHA-256, lowercase hex, over canonical JSON bytes |
| Canonicalization | object keys sorted, no insignificant whitespace, UTF-8, `undefined` omitted, arrays in order |
| Compact proof | gzip (DEFLATE) of the canonical body, base64url without padding |
| Chain link | `prevReceiptHash` = SHA-256 of the previous receipt body, `GENESIS` for the first |
| Randomness | 16 bytes from the platform CSPRNG for `receiptId` only |

In scope for reports:

- a way to make a modified receipt or chain verify as VALID;
- a way to make an unmodified chain verify as TAMPERED;
- a canonicalization difference between two runtimes that lets the same body hash differently (this would
  break cross-environment verification);
- signature malleability, DER/raw confusion, or acceptance of a truncated or zeroed signature;
- a `compactProof` that decodes to something other than the signed body yet passes;
- cross-chain replay: a receipt from agent A verifying inside agent B's chain;
- anything in `packages/core`, `packages/verifier`, `integrations/` or `docs/` that leaks the payload a
  receipt is supposed to hash only;
- XSS or script injection in the verifier pages, which handle untrusted chain files.

Out of scope, by design (documented in the spec, §13):

- a tool that lies about what it did while returning consistent hashes;
- a compromised or stolen signing key — key custody is the root of trust;
- truncation of the tail of a chain without an anchored head (`--expect-head` exists for this);
- timestamps: receipts carry the agent's clock, not attested time (RFC 3161 anchoring is v0.2 work);
- hash confirmation attacks on low-entropy inputs. Receipts are pseudonymous, not anonymous;
- denial of service through very large chain files, beyond the browser tab becoming slow.

## The trust boundary, plainly

A receipt is a statement signed by one key: *this agent ran this tool, on this input hash, and got this output
hash, at this time, after the receipt before it*. That is all it says.

What that buys you: nobody who can write to your logs, your database or your object store can change the
record without breaking a signature and every link after it, and any third party can check that in a browser
without trusting your infrastructure.

What it does not buy you: it does not prove the tool did the right thing, it does not stop an agent from
acting, and it does not survive a stolen key. Verification proves the chain is internally consistent with a
given public key — deciding that the key belongs to the agent you think it does is your job, through key
distribution and pinning.

The private key never leaves the agent process. In the reference implementation it is non-extractable where
the platform allows it, so even code running in the same page cannot export it.
