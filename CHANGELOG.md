# Changelog

All notable changes to AEGIS-Evidence are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). The protocol version (`AEP v0.1`) and the package
version (`0.1.0`) move together for now.

## [0.3.1] — 2026-12-16

Code release. This tags the repository at the state that contains signed key rotation, RFC 3161 timestamp
anchoring, the chain-directory model with its `aegis-sign` / `aegis-rotate` / `aegis-timestamp` CLIs, the Docker
image, and the verification workflow. The full change list is the `[0.3.0]` section below, which was never
published on its own; 0.3.1 is that work, released.

This is a release of the code itself, not a package publish: the npm package `@zopair/aegis-evidence` stays at
0.2.2, and no registry was touched for this tag.

### Changed
- `.github/workflows/verify-receipts.yml` runs on manual dispatch only (`workflow_dispatch`), with no push or
  pull_request triggers, so no cloud runs start automatically.
- `package.json` version is 0.3.1.

## [0.3.0] — unreleased

### Added
- `bin/aegis-sign.mjs`, `bin/aegis-rotate.mjs`, `bin/aegis-timestamp.mjs`: file-level CLIs over the core
  signer, so a chain can be produced and maintained from a shell instead of from inside the agent process.
- Chain directories (`packages/core/chaindir.mjs`): a manifest lists the chain files in order, and rotation
  certificates bridge the boundaries between them. `chainPosition()` reads the tail receipt, or the head and
  sequence number a rotation handed over.
- `verifyChainSet()` in the verifier, plus `--dir`, `--chain` and `--rotations` on the CLI: several chain files
  verify as one continuous sequence across key changes, with the failing step named as usual.
- RFC 3161 anchoring from the command line. The TimeStampReq is built as ASN.1 DER with no dependency, the
  token's `messageImprint` is parsed out of the CMS structure and compared with the head, and the CMS signature
  is checked with `openssl ts -verify` when openssl is installed. Without openssl the token is still saved and
  the imprint still checked; the script says plainly that the signature was not verified.
- `tests/e2e-rotation-set.test.mjs` (7 tests) and `tests/e2e-timestamp.test.mjs` (5 tests, offline, against a
  committed freetsa token).
- `.github/workflows/verify-receipts.yml`: test suite on Node 20 and 22, then verification of a committed
  evidence directory, failing the build on tamper and on an anchored-head mismatch.
- The Dockerfile now serves both entrypoints: the verifier by default, the MCP server with
  `--entrypoint node`, on Node 20 plus openssl and nothing else.

### Changed
- The Dockerfile no longer installs anything at run time and runs as a non-root user.

## [0.2.2] — unreleased

### Added
- Optional per-receipt `inputSalt` in the signed body, behind `createReceiptSigner({ saltInputs: true })`.
  `inputHash` becomes SHA-256 over `{ inputSalt, input }`, so low-entropy inputs cannot be recovered by
  precomputed guesses while verification stays offline. Receipts without the field verify unchanged.
- `tests/e2e-salt.test.mjs`: 4 tests — a salted receipt verifies, an unsalted one still verifies, a stripped
  salt is detected, and a precomputed guess only matches when the salt is known.
- Spec §3.1 and §13 describe the optional field and the limit it answers.

### Changed
- Spec §13 and the README state plainly that a receipt proves integrity, not confidentiality.

## [0.2.1] — 2026-12-16 (published to npm)

### Fixed
- `bin/aegis-mcp-server.mjs` now starts when invoked through a bin symlink (`npx`, `node_modules/.bin`, a global
  install). The entry check compared `import.meta.url` against `process.argv[1]` as strings, which is false
  through a symlink, so the published 0.2.0 binary exited silently. 0.2.1 compares real paths.
- The npx form is `npx -y -p @zopair/aegis-evidence aegis-mcp-server`. Without `-p`, npm cannot choose between
  the two binaries and fails with "could not determine executable to run".

## [0.2.0] — 2026-12-16

Version 0.2.0 marks the MCP release: a standalone stdio server, external timestamp anchoring, key rotation and
a set of drop-in adapters, on top of the unchanged AEP/0.1 receipt format.

### Added
- `bin/aegis-mcp-server.mjs`: stdio MCP server with `aegis_sign_step`, `aegis_verify_chain` and
  `aegis_anchor_head`. Listed on Glama: https://glama.ai/mcp/servers/zopair/AEGIS-Evidence
- `packages/core/anchor.mjs`: append-only witness file and free RFC 3161 timestamp anchoring.
- `packages/core/rotation.mjs`: key rotation inside one chain, with a certificate signed by the outgoing key.
- Four adapters in `integrations/`: filesystem, SQLite/Postgres, fetch/browser, and an Ollama agent audit.
- `docs/MCP-SERVER.md`, `docs/GLAMA-LISTING.md`, `docs/PUBLISH-NPM.md`, `docs/OLLAMA-AUDIT-DEMO.md`.
- `Dockerfile` for the server, so registries and CI can build it.

### Tests
- `tests/e2e-audit.test.mjs`: 10 tests, 10 pass.
- `tests/e2e-anchor-rotation.test.mjs`: 7 tests, 7 pass.

## [0.1.1] — 2026-12-15

### Added
- `bin/aegis-mcp-server.mjs`: standalone stdio MCP server with `aegis_sign_step`, `aegis_verify_chain` and
  `aegis_anchor_head`. Zero dependencies. Tested over real stdio; transcript in `docs/MCP-SERVER.md`.
- `packages/core/anchor.mjs`: chain-head anchoring with an append-only witness file and a free RFC 3161
  timestamp authority. Both backends run live.
- `packages/core/rotation.mjs`: key rotation inside one chain. The outgoing key signs a rotation certificate
  that pins the head and sequence number it hands over; `verifyChainWithRotation()` follows the hand-off and
  rejects an unsigned key change.
- `tests/e2e-anchor-rotation.test.mjs`: 7 tests covering anchoring, rotation, tampering after rotation,
  unsigned key changes and forged certificates.
- `docs/MCP-SERVER.md`, `docs/GLAMA-LISTING.md`, `docs/PUBLISH-NPM.md`.
- Three drop-in MCP integration adapters, each runnable against a real local target:
  `integrations/mcp-filesystem-audit.mjs` (temp directory), `integrations/mcp-postgres-sqlite-audit.mjs`
  (real SQLite file via `node:sqlite`), `integrations/mcp-fetch-browser-audit.mjs` (live HTTPS fetch).

### Changed
- `createReceiptSigner()` accepts optional `head` and `seq`, so a rotated key continues the existing chain.
- Wording: "Supports EU AI Act Art. 12 & 14 Record-Keeping Obligations" replaces the earlier "Art. 12 & 14 ready".

## [0.1.0] — 2026-12-15

The first public specification and reference implementation of cryptographic execution receipts for AI agents.

### Added

**Specification**

- `spec/AEP-v0.1.md` — normative specification of AEP v0.1: the receipt object and its eight signed fields,
  canonical serialization rules, SHA-256 hashing, ECDSA P-256 signing (raw `r‖s`, base64url), chain
  construction from `GENESIS`, the `compactProof` transport field (gzip + base64url), the verification
  algorithm with stop-at-first-failure semantics, the chain-document format, `#proof=` links, the threat
  model, conformance levels and versioning rules.
- `schema/receipt.schema.json` — JSON Schema, Draft 2020-12, for a receipt and for the chain document.

**Core**

- `packages/core/aegis-receipt.mjs` — 188 lines, zero dependencies, Web Crypto only, browser and Node 20+.
  Exports `generateAgentKeys`, `createReceiptSigner`, `wrapTool(toolName, fn, signer)`, `canonical`,
  `sha256Hex`, `packProof` / `unpackProof`, `receiptBody` and `receiptHash`. `wrapTool` wraps any existing
  tool without changing its signature, emitting a signed receipt chained to the previous one, with the
  tool's input and output reduced to SHA-256 hashes.

**Verifier**

- `packages/verifier/verify-cli.mjs` — standalone verifier, usable from the terminal or as a module.
  Checks field shape, sequence, every signature, every `compactProof` and every chain link; stops at the
  first failure and reports the exact position. Exit codes: `0` VALID, `1` TAMPER DETECTED, `2` usage or
  I/O error. `--json` for machine output, `--expect-head` to detect a truncated or extended tail against an
  anchored head hash.

**Integrations**

- `integrations/mcp-middleware-example.mjs` — a working, zero-dependency MCP server over stdio where every
  `tools/call` result carries its signed receipt in `_meta`, plus the same pattern for any tool-calling agent.

**Public verifier**

- `docs/index.html` — single-file playground and verifier: run a four-step demo agent, tamper with step 2 and
  watch the verifier name it, import or paste a chain, export a chain, and share a `#proof=` link that
  verifies on load with no backend, no network calls and no telemetry.
- `docs/proof/index.html` — a fixed proof snapshot: one real exported chain embedded and verified on load,
  for links that need to be short.
- `docs/LAUNCH-KIT.md` — pull-request, Show HN and LinkedIn copy, with the honest limits kept in.

**Tests**

- `tests/e2e-audit.test.mjs` — 10 tests: non-extractable P-256 keys, a four-step chain, zero payload leakage,
  VALID 4/4, a one-character tamper rejected at step 2, the same outcomes through the real CLI process, a
  removed middle receipt, a foreign key, canonical-form stability, and anchored truncation detection.
- `tests/browser-audit.test.mjs` — headless Chromium audit of the playground over the DevTools protocol with
  no extra packages: signing, export, `#proof=` verification and tamper detection, with zero console errors.

**Repository**

- README, MIT license, CI pipeline template (`docs/ci-template.yml`), SECURITY, CONTRIBUTING and this
  changelog.

### Known limitations

- A bare chain cannot detect truncation of its tail; `--expect-head` anchors it.
- Timestamps are the agent's clock; RFC 3161 anchoring is planned for v0.2.
- Key rotation, revocation and multi-signer quorums are not in v0.1.
- Receipts are pseudonymous, not anonymous: a hash of a low-entropy input can be confirmed by guessing.

[0.1.0]: https://github.com/zopair/AEGIS-Evidence/releases/tag/v0.1.0
