# AEGIS-Evidence — launch kit

Final copy-paste texts for the v0.2.0 launch. Every claim is limited to what the repository does today, and
the install forms are separated by what actually works right now.

- Repository: <https://github.com/zopair/AEGIS-Evidence>
- Playground: <https://zopair.github.io/AEGIS-Evidence/>
- Live proof page: <https://zopair.github.io/AEGIS-Evidence/proof/>
- Glama listing: <https://glama.ai/mcp/servers/zopair/AEGIS-Evidence>
- License: MIT, 2026, Aly Hussein Zopair

---

## 1. Show HN

**Title (exact):**

```
Show HN: AEGIS-Evidence – Zero-dependency cryptographic execution receipts for AI agents
```

**Body:**

```
I built this because of a small annoyance that turned into a bigger one: when an AI agent does something on
your behalf, the record of what it did is a log line. Whoever can write to that log can rewrite it, and nothing
in it proves the agent actually ran the tool it claims it ran.

The usual answer is to ship the whole transcript to some observability service. That is exactly backwards for
anything sensitive: to prove what happened, you hand over the prompts, the arguments and the results.

AEGIS-Evidence is the opposite trade. Wrap a tool, and every call emits a signed receipt:

  const executePayment = wrapTool('execute_payment', executePaymentImpl, signer);

The receipt holds the tool name, the SHA-256 of the input, the SHA-256 of the output, and the hash of the
previous receipt. The payload never enters it. Chain the receipts and one altered character anywhere in the
history breaks verification at that exact step, with the verifier naming the position.

What is in the repo:

- A 188-line zero-dependency core on Web Crypto: ECDSA P-256 signatures over SHA-256 hashes. Same file runs in
  the browser and in Node 20+, no build step, no install.
- A standalone stdio MCP server with three tools (aegis_sign_step, aegis_verify_chain, aegis_anchor_head), so
  an agent's MCP tool calls can be signed without changing the tools.
- RFC 3161 external timestamp anchoring: pin the chain head with a free timestamp authority so "when" is
  provable by a third party, not just asserted by the agent's own clock.
- Signed key rotation: the outgoing key signs a certificate that pins the head it hands over, so a new key
  continues the same chain instead of starting a new one.
- 17 tests that run with no install step: `node tests/e2e-audit.test.mjs` and
  `node tests/e2e-anchor-rotation.test.mjs`.

What it does not do, because these get asked first: it does not prove a tool's output was correct, it does not
prevent an agent from acting, a stolen signing key forges receipts, a truncated tail is invisible unless you
anchor the head, and the RFC 3161 token is recorded but its CMS signature is not verified yet. All of that is
written down in the README rather than discovered later.

Playground, verifies a chain in the browser with no backend: https://zopair.github.io/AEGIS-Evidence/
A fixed 4-step chain, always valid, to see what the evidence looks like: https://zopair.github.io/AEGIS-Evidence/proof/
Repo and spec: https://github.com/zopair/AEGIS-Evidence

MIT, no dependencies, no telemetry, no account.
```

---

## 2. LinkedIn follow-up comment

Post as a new comment on the existing AEGIS-Evidence post. Do not edit the original post.

```
Follow-up on AEGIS-Evidence, one release later.

It is now listed on Glama, the MCP server registry, with the three tools introspected and running:
https://glama.ai/mcp/servers/zopair/AEGIS-Evidence

What shipped since the first post:

- A standalone stdio MCP server, zero dependencies, so an agent's MCP tool calls are signed without touching the
  tools themselves.
- RFC 3161 external timestamp anchoring: the chain head is pinned by a free timestamp authority, so "when" is
  provable by a third party, not just by the agent's own clock.
- Signed key rotation: the outgoing key signs the hand-off, so a rotated key continues the same chain instead of
  starting a new one.
- Four drop-in adapters: filesystem, SQLite/Postgres, fetch/browser, and a local-model agent audit.
- 17 tests, no install step: node tests/e2e-audit.test.mjs and node tests/e2e-anchor-rotation.test.mjs.

Still true, and still the point: receipts carry SHA-256 hashes, never the payloads, so an audit trail exists
without retaining prompts, arguments or results.

Verify a real chain in the browser, no backend: https://zopair.github.io/AEGIS-Evidence/
Fixed proof page: https://zopair.github.io/AEGIS-Evidence/proof/

MIT, zero dependencies.
```

---

## 3. Install forms (do not mix these up)

| Form | Works today? | Command |
| --- | --- | --- |
| Local clone | yes | `node /absolute/path/to/AEGIS-Evidence/bin/aegis-mcp-server.mjs` |
| npm | only after publishing | `npx -y @zopair/aegis-evidence aegis-mcp-server` |

The package is not on npm yet: `registry.npmjs.org/@zopair/aegis-evidence` returns 404 as of 2026-12-16.
`docs/PUBLISH-NPM.md` holds the single command that fixes that.

---

## 4. Appendix — awesome-list entries

### punkpeye/awesome-mcp-servers (opened as PR #23254)

```markdown
- [zopair/AEGIS-Evidence](https://github.com/zopair/AEGIS-Evidence) [![AEGIS-Evidence MCP server](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence/badges/score.svg)](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence) 📇 🏠 - Zero-dependency MCP server & protocol emitting ECDSA P-256 signed, SHA-256 hash-chained execution receipts with RFC 3161 anchoring and offline verification.
```

### e2b-dev/awesome-ai-agents (opened as PR #2348)

```markdown
## [AEGIS-Evidence Protocol](https://github.com/zopair/AEGIS-Evidence)
Cryptographic execution receipts for AI agent tool calls
<details>

### Category
Infrastructure, Tooling, Auditing

### Description
- **Signed receipts**: `wrapTool(toolName, fn, signer)` wraps any agent tool; each call emits an ECDSA P-256 receipt over the SHA-256 hashes of its input and output, and payloads never enter the receipt.
- **Hash chain**: every receipt carries the previous receipt's hash, so one altered character breaks verification at that step and the verifier names the position.
- **Offline verifier**: CLI (exits non-zero on tamper) plus a browser verifier and `#proof=` links, no backend.

### Links
- [GitHub](https://github.com/zopair/AEGIS-Evidence)
- [Live verifier](https://zopair.github.io/AEGIS-Evidence/proof/)
</details>
```
