# Contributing to AEGIS-Evidence

Two kinds of contribution matter here: code that keeps the implementation small and correct, and research
that breaks the protocol on paper before someone breaks it in production.

## Ground rules

1. **Zero runtime dependencies.** `packages/core/aegis-receipt.mjs` and `packages/verifier/verify-cli.mjs`
   must keep working with nothing but the platform: Web Crypto, `CompressionStream`, `node:fs`,
   `node:readline`. A pull request that adds a dependency to a shipped package will be declined, however
   convenient it is.
2. **Tests use no dependencies either.** `node:test`, `node:assert` and the Node standard library only. No
   test framework, no browser automation package. The browser audit drives Chrome over the DevTools protocol
   with the built-in `WebSocket`, on purpose.
3. **Signing must be byte-identical everywhere.** A receipt signed in Chrome must verify in Node and the other
   way round. That means the determinism rules below are not style preferences; they are the protocol.
4. **No payloads in receipts.** Never add arguments, results, prompts or model output to a receipt, not even
   behind a flag.
5. **Spec first.** A change to the receipt shape, canonicalization, hashing, signing or the chain rule needs a
   change to `spec/AEP-v0.1.md` in the same pull request, plus a version note.

## Determinism rules for signing

These are the rules that keep a receipt verifiable across runtimes and platforms. Break one and the same call
hashes differently in two places:

- **Canonical JSON only.** Sort object keys with `Array.prototype.sort()` semantics (UTF-16 code units), no
  whitespace, UTF-8 output, `undefined` members omitted, `null` preserved, arrays in order. Use
  `canonical()`; do not hand-roll `JSON.stringify` with a replacer.
- **No floats in signed bodies.** `seq` is an integer. A value that serializes as `1.0` in one runtime and
  `1` in another is a verification failure waiting to happen.
- **Fixed field order is irrelevant; the field set is not.** The body is exactly the eight fields in
  `RECEIPT_FIELDS`. Adding a field is a spec change.
- **Timestamps are ISO-8601 UTC with milliseconds**, produced from `Date.prototype.toISOString()`. Never a
  locale format, never a local offset.
- **Signatures are raw `r‖s`.** Web Crypto returns 64 bytes; if you touch another library, convert DER to raw
  before base64url encoding. No padding on the base64url output.
- **One random value per receipt.** `receiptId` uses 16 CSPRNG bytes. Everything else in the body must be
  derived from the call itself, so two runs of the same call differ only in `receiptId` and `timestamp`.
- **Same bytes signed and verified.** The signed message is the canonical body, not a digest of it and not the
  full receipt including `signature` or `compactProof`.

`tests/e2e-audit.test.mjs` fails if the canonical form drifts, if a payload leaks into a receipt, or if a
one-character change anywhere in the chain still verifies. Keep it that way.

## Getting set up

```bash
git clone https://github.com/zopair/AEGIS-Evidence
cd AEGIS-Evidence
node --version        # 20 or newer
node tests/e2e-audit.test.mjs
```

There is no install step, no build step and no lockfile. The browser audit additionally needs a Chrome binary:

```bash
node tests/browser-audit.test.mjs
```

## What to work on

- **Protocol research.** Attacks on the chain construction, canonicalization edge cases, cross-runtime
  differences, truncation and anchoring, key rotation designs. Open an issue with the argument before writing
  code.
- **Interoperability.** Implementations in other languages are the real test of a specification. If you write
  one, say so in an issue and we will link it from the spec.
- **Integrations.** MCP servers, agent frameworks, CI gates. `integrations/mcp-middleware-example.mjs` is the
  pattern: show the middleware, keep the dependency count at zero.
- **Docs.** A confusing paragraph in the spec is a defect. Tell us which one.

## Pull requests

- One concern per pull request. Say what breaks without it.
- Run both test files and paste the real output. A pull request that claims a passing test without output
  will be asked for it.
- Keep `packages/core/aegis-receipt.mjs` under 200 lines. It is a feature that the whole library fits in one
  reading.
- Match the surrounding style: no semicolon-free reformatting, no drive-by renames, comments that explain why
  rather than what.
- Do not add badges, funding links or marketing copy to the README as part of an unrelated change.

## Reporting security issues

Do not open a public issue. See [SECURITY.md](SECURITY.md) for the private channel and the cryptographic scope.

## Code of conduct

Participation is covered by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

Contributions are accepted under the MIT license, © 2026 Aly Hussein Zopair.
