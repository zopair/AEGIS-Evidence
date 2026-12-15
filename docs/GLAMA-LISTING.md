# glama.ai listing material

Copy-paste fields for a glama.ai MCP server listing. This file exists so the listing copy never leaks into
the README.

## Server

- **Name:** AEGIS-Evidence
- **Package:** `@zopair/aegis-evidence` (bin: `aegis-mcp-server`)
- **Transport:** stdio
- **Runtime:** Node.js >= 20
- **Dependencies:** none
- **License:** MIT
- **Repository:** https://github.com/zopair/AEGIS-Evidence
- **Source file:** `bin/aegis-mcp-server.mjs`

## Description

Signed execution receipts for MCP tool calls. Every step an agent signs is hashed into an ECDSA P-256 receipt
that chains to the previous one, so a single altered character anywhere in the history breaks verification at
that exact step. Receipts carry hashes, never payloads. Chains can be pinned with a free RFC 3161 timestamp and
continued across a key rotation without breaking.

## Tools

| Name | What it does |
| --- | --- |
| `aegis_sign_step` | Sign one agent step and emit an AEP receipt chained to the previous receipt. Only hashes of the input and output are recorded; the payloads never enter the receipt. |
| `aegis_verify_chain` | Verify a receipt chain: every signature, every compactProof and every chain link. Stops at the first failure and reports the exact step. |
| `aegis_anchor_head` | Pin the current chain head outside the chain so silent tail truncation becomes detectable. Backends: file (append-only witness file, default) or rfc3161 (free timestamp authority, no credential). |

## Install / run

```bash
npx -y @zopair/aegis-evidence aegis-mcp-server
```

Or from source: `node bin/aegis-mcp-server.mjs`.

## Categories

Developer Tools · Security · Observability · Compliance

## Notes for the listing reviewer

- Installable MCP server package, not a library: the `bin` entry `aegis-mcp-server` starts a stdio server.
- No API keys, no accounts, no paid services. The only network call is optional (RFC 3161 timestamp).
- The package is not published to npm yet; until it is, the runnable path is `node bin/aegis-mcp-server.mjs`
  from the repository.
