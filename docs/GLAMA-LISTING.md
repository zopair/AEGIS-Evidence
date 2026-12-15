# Glama listing kit

**Status: listed.** <https://glama.ai/mcp/servers/zopair/AEGIS-Evidence> — submitted and live on 2026-12-16,
claimed by `zopair` (the account was created through GitHub OAuth as the repository owner, so claiming was
immediate).

**Badge, exactly as Glama's admin page hands it over** (Admin → GitHub Badge → Score Badge):

```md
[![AEGIS-Evidence MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence/badges/score.svg)](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence)
```

Card variant, also offered there:

```md
[![AEGIS-Evidence MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence/badges/card.svg)](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence)
```

The score badge is in `README.md` already. This satisfies the awesome-mcp-servers check, which looks for a line
containing both `glama.ai/mcp/servers/` and `/badges/score.svg`.

**Build and introspection: fixed and passing.** Glama's first inferred build failed: it generated
`pnpm install` + `pnpm run build` and started the server with
`mcp-proxy -- node ./packages/verifier/verify-cli.mjs`, which is the verifier CLI, not the MCP server, so the
tool list came back empty. In Admin → Dockerfile the values were replaced with:

```json
[ 'node --check bin/aegis-mcp-server.mjs' ]
```

for the build steps and

```json
[ 'mcp-proxy', '--', 'node', './bin/aegis-mcp-server.mjs' ]
```

for the CMD. The build test then succeeded: its log shows `aegis-evidence MCP server ready · 3 tools` and the
full `tools/list` payload. The public Schema tab now lists `aegis_sign_step`, `aegis_verify_chain` and
`aegis_anchor_head` with their input schemas, the capability set is `tools: {}`, and the Discovery score went
from 8% to 25%.

**Still open on the listing:** no release has been created from the successful build yet ("Build & Release" on
the same admin page), and Glama's own category picker shows Agent Security and Security — the three we tried to
set by hand did not persist, so what is displayed comes from Glama's analysis.

The rest of this file is the copy-paste kit used for the submission, kept for edits and for the PR text.

## Steps (from glama.ai's public pages)

Sources: <https://glama.ai/mcp/faq> (submit, claim, `glama.json`) and <https://glama.ai/mcp/methodology>
(indexing pipeline).

1. **Sign in to glama.ai with GitHub**, as `zopair`. Maintainer verification is GitHub OAuth, and Glama checks
   that the submitter has write or admin access to the repository being listed.
2. **Open <https://glama.ai/mcp/servers> and click `Add MCP Server`.** The FAQ describes the form as three
   fields: the GitHub repository URL, a display name, and a short description. Values are in the kit below.
3. **Submit `https://github.com/zopair/AEGIS-Evidence`.** Glama then runs automated checks: licence detection,
   security scan, health test. The FAQ says most submissions pass automatically within minutes and become
   discoverable through search, category pages and recommendation feeds.
4. **What happens behind that click** (methodology page): Glama syncs the repository, builds it from a
   Dockerfile — either one in the repo or one its AI build system infers from the project layout — runs it in a
   Firecracker microVM, and performs the MCP introspection exchange (`tools/list`, `resources/list`,
   `prompts/list`) to capture the full JSON Schema of every tool. If the build does not succeed, the listing page
   is preserved but the server is not discoverable in search or categories. **This repository has no Dockerfile
   yet**, so the first build relies on Glama inferring one. If the listing shows as not discoverable, adding a
   Dockerfile is the fix.
5. **Claim the listing.** Open `<listing-url>/admin` and sign in. Because `zopair` owns the repository, access is
   immediate — no form, no `glama.json`. (`glama.json` is only for repositories owned by an organisation.)
   Claiming unlocks Admin → Listing (display name, description, categories, README) and Admin → Dockerfile.
6. **Copy the score badge** from the listing into `README.md` (snippet below). This is the piece the
   awesome-mcp-servers bot looks for.

### Listing URL

**Live:** <https://glama.ai/mcp/servers/zopair/AEGIS-Evidence>

Confirmed shape from Glama's own directory: `https://glama.ai/mcp/servers/<owner>/<repo>` — for example
<https://glama.ai/mcp/servers/ClickHouse/loom>. So the expected URL here is
**<https://glama.ai/mcp/servers/zopair/AEGIS-Evidence>**. Not confirmed: whether Glama keeps the repository's
capitalisation in the slug (the ClickHouse example suggests it does) and whether it lowercases it. Read the URL
Glama redirects to after submission rather than trusting this line.

### Badge

Confirmed working badge URL (an SVG is served at this path):

```md
[![zopair/AEGIS-Evidence MCP server](https://glama.ai/mcp/servers/@zopair/AEGIS-Evidence/badges/score.svg)](https://glama.ai/mcp/servers/zopair/AEGIS-Evidence)
```

Not confirmed from glama.ai's own docs: the exact badge markup it hands you. The `/badges/score.svg` path is
confirmed to return an SVG for a live listing, and the `@owner/repo` form appears in real projects' READMEs.

### What the awesome-mcp-servers bot actually checks

From the list's own workflow, `.github/workflows/check-glama.yml`, on the added lines of a PR:

```js
const hasGlama = newAddedLines.some(line =>
  line.includes('glama.ai/mcp/servers/') && line.includes('/badges/score.svg'));
```

So the entry line in that list must contain the badge URL, not just a link to the listing. Without it the PR
fails the check. That is why the punkpeye PR waits for the listing to exist.

## Copy-paste kit

### Display name

```
AEGIS-Evidence
```

### Short description (under 200 characters)

```
Signed execution receipts for MCP tool calls: every step is hashed into an ECDSA P-256 receipt chained to the previous one, so one altered character breaks verification at that exact step.
```

### Longer description

```
AEGIS-Evidence puts cryptographic receipts on MCP tool calls. Every step an agent takes is hashed into an ECDSA P-256 receipt that chains to the previous one; input and output are hashed, never stored, so an audit trail exists without retaining prompts or payloads. Verification is offline and deterministic: a CLI that exits non-zero on tamper, or a browser page that needs no backend. Chain heads can be pinned with an append-only witness file or a free RFC 3161 timestamp, and a key can be rotated mid-chain with a certificate signed by the outgoing key. Supports EU AI Act Art. 12 & 14 Record-Keeping Obligations. Zero runtime dependencies, MIT licensed.
```

### Install and run

Works today (absolute path, nothing published):

```bash
node /absolute/path/to/AEGIS-Evidence/bin/aegis-mcp-server.mjs
```

After publishing to npm (see `docs/PUBLISH-NPM.md`):

```bash
npx -y @zopair/aegis-evidence aegis-mcp-server
```

Note for the listing: the package is **not on npm yet**. The `npx` form only works after `npm publish`, so
until then a listing must show the absolute-path form. The package name is `@zopair/aegis-evidence` and the
binary is `aegis-mcp-server`; there is no separate `@zopair/aegis-evidence-mcp` package.

### Tools, with the real input schemas from `bin/aegis-mcp-server.mjs`

**`aegis_sign_step`** — Sign one agent step and emit an AEP receipt chained to the previous receipt. Only hashes
of the input and output are recorded; the payloads never enter the receipt.

```json
{
  "type": "object",
  "properties": {
    "toolName": { "type": "string", "description": "Name of the tool call being signed, e.g. execute_payment." },
    "input": { "description": "The tool input. Hashed, never stored." },
    "output": { "description": "The tool output. Hashed, never stored." },
    "agentId": { "type": "string", "description": "Optional agent identity for a new chain." }
  },
  "required": ["toolName"]
}
```

**`aegis_verify_chain`** — Verify a receipt chain: every signature, every compactProof and every chain link.
Stops at the first failure and reports the exact step.

```json
{
  "type": "object",
  "properties": {
    "receipts": { "type": "array", "description": "Receipts to verify. Omit to verify this server's own chain." },
    "publicKey": { "type": "object", "description": "JWK of the signing agent. Omit with receipts to use this server's key." },
    "expectHead": { "type": "string", "description": "Optional anchored head hash, to detect a truncated tail." }
  }
}
```

**`aegis_anchor_head`** — Pin the current chain head outside the chain so silent tail truncation becomes
detectable. Backends: file (append-only witness file, default) or rfc3161 (free timestamp authority, no
credential).

```json
{
  "type": "object",
  "properties": {
    "backend": { "type": "string", "enum": ["file", "rfc3161"], "description": "Anchor backend. Default file." },
    "note": { "type": "string", "description": "Optional note stored with the anchor." },
    "head": { "type": "string", "description": "Head to anchor. Omit to anchor this server's current head." }
  }
}
```

### mcpServers JSON — Claude Desktop

Works today:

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

After publishing:

```json
{
  "mcpServers": {
    "aegis-evidence": {
      "command": "npx",
      "args": ["-y", "@zopair/aegis-evidence", "aegis-mcp-server"]
    }
  }
}
```

### mcpServers JSON — Cursor

Works today (`.cursor/mcp.json` in the project, or `~/.cursor/mcp.json`):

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

After publishing:

```json
{
  "mcpServers": {
    "aegis-evidence": {
      "command": "npx",
      "args": ["-y", "@zopair/aegis-evidence", "aegis-mcp-server"]
    }
  }
}
```

### Facts a listing asks for

| Field | Value |
| --- | --- |
| Repository | https://github.com/zopair/AEGIS-Evidence |
| Server source | `bin/aegis-mcp-server.mjs` |
| Language | JavaScript (Node.js >= 20, ESM, `.mjs`) |
| Runtime dependencies | none |
| Transport | stdio |
| Licence | MIT |
| Author | Aly Hussein Zopair (https://github.com/zopair) |
| Live proof page | https://zopair.github.io/AEGIS-Evidence/proof/ |
| Live verifier | https://zopair.github.io/AEGIS-Evidence/ |
| Package | `@zopair/aegis-evidence` — **not published to npm yet** |
| Categories | Developer Tools · Security · Observability · Compliance |
| Authentication | none — no API key, no account, no paid service |
| Network use | none by default; only when `aegis_anchor_head` is called with `backend: "rfc3161"` (freetsa.org) |

### Known limits to state honestly if asked

- The server starts a fresh chain at `GENESIS` with an in-memory key pair each run; the witness file carries
  continuity between runs.
- The RFC 3161 token is recorded but its CMS signature is not verified in v0.1.
