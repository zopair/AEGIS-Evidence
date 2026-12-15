# AEGIS-Evidence MCP server

A standalone Model Context Protocol server that puts signed execution receipts on MCP tool calls. Stdio
transport, zero dependencies, Node 20+.

```bash
node bin/aegis-mcp-server.mjs
```

| Tool | Input | What it returns |
| --- | --- | --- |
| `aegis_sign_step` | `toolName` (required), `input`, `output`, `agentId` | the new receipt, its `seq`, the chain `head`, and the agent public key (JWK) |
| `aegis_verify_chain` | `receipts` (optional), `publicKey` (optional), `expectHead` (optional) | `valid`, `verified`/`total`, `tamperedAt`, per-step status, `head` |
| `aegis_anchor_head` | `backend` (`file` or `rfc3161`), `note`, `head` | the anchor reference and the `expectHead` value to verify against later |

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `AEGIS_AGENT_ID` | `agent:mcp-server` | identity recorded in every receipt |
| `AEGIS_ANCHOR_FILE` | `~/.aegis-witness.log` | append-only witness file for the `file` backend |
| `AEGIS_TSA_URL` | `https://freetsa.org/tsr` | RFC 3161 authority for the `rfc3161` backend |

## Client setup

**Claude Desktop** — `claude_desktop_config.json`:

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

**Cursor** — `.cursor/mcp.json` in the project, or `~/.cursor/mcp.json`:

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

**Any other MCP client** — command `node`, args `["<repo>/bin/aegis-mcp-server.mjs"]`, transport stdio.

## Real transcript

Produced by a local run on 2026-12-15 with `node bin/aegis-mcp-server.mjs` spawned over stdio by a small
client that sends `initialize`, `tools/list`, then one `tools/call` per tool. Nothing here is edited except
the base64 TSA token, which is cut for length and marked where it is cut.

```text
[server stderr] aegis-evidence MCP server ready · 3 tools · agent agent:test-runner
### initialize
{"protocolVersion":"2024-11-05","capabilities":{"tools":{}},"serverInfo":{"name":"aegis-evidence","version":"0.1.0"}}

### tools/list
- aegis_sign_step: Sign one agent step and emit an AEP receipt chained to the previous receipt.
- aegis_verify_chain: Verify a receipt chain: every signature, every compactProof and every chain link.
- aegis_anchor_head: Pin the current chain head outside the chain so silent tail truncation becomes detectable.

### aegis_sign_step #1
{
  "receipt": {
    "receiptId": "aep_CB6Kcvwki93Wa8_B2IESFA",
    "agentId": "agent:test-runner",
    "toolName": "execute_payment",
    "seq": 1,
    "inputHash": "560c54489d560ce022527aafbf57432a17060280d6a43a1c12f7d917d26d8668",
    "outputHash": "560c54489d560ce022527aafbf57432a17060280d6a43a1c12f7d917d26d8668",
    "prevReceiptHash": "GENESIS",
    "timestamp": "2026-12-15T20:57:24.664Z",
    "signature": "Fz9Wylsl-yOcuKKT9Y6zpEd0y2WTXm6cN0CQuiwtpssiNxbhwAecQM2TWADCuIu1_Il3OgWYGLC-ount2CA-LQ",
    "compactProof": "H4sIAAAAAAAAA62PzUqGQBRA3-Wux5i5zo_Ori-sJPgWGQRt5OZcS0qddPwqonePkN6g3eEsDpwvoCeeUh3A7-QTrylbtmniBQQMU9zSNa3P4MFY2RmtizL8EktEg46of-yN0zmSctJKLGSwpHNSncLehVK5gDYU1hYgYN7Sv_biwqdb7niIf9Gr6lg1dQMClt3vaxzbi4O96U7vL0OZ31PRHrCumstzELDyG3glIA0jr4nGCB5Qos0UZsrcofTGedRn1uoHEJDm-fVII4MH_uBuS9xG-hx5SvD9AzULwulPAQAA"
  },
  "seq": 1,
  "head": "222e04482b7344625d86760d0340d27e08121c3996f3f49e20c013cd7f60a06b",
  "agentId": "agent:test-runner",
  "publicKey": {
    "key_ops": [
      "verify"
    ],
    "ext": true,
    "kty": "EC",
    "x": "eETNO2WozRMF9BgeWYw2SiX5I8qdh8VdariqvDoajFU",
    "y": "nf5jsIVDSaQRsjB20-6Km27aeCvCvOqZaWSVbur6QDI",
    "crv": "P-256"
  },
  "note": "output hashed, not stored",
  "outputHashEcho": "560c54489d560ce022527aafbf57432a17060280d6a43a1c12f7d917d26d8668",
  "outputReturned": "hashed only"
}

### aegis_sign_step #2
{
  "receipt": {
    "receiptId": "aep_6eQ59UuZA4QX3T9PtI14RA",
    "agentId": "agent:test-runner",
    "toolName": "write_file",
    "seq": 2,
    "inputHash": "f1e315a560763fcc966159bdae9a78333c4d9f99766c56fbab7101aa7b3ff7a7",
    "outputHash": "f1e315a560763fcc966159bdae9a78333c4d9f99766c56fbab7101aa7b3ff7a7",
    "prevReceiptHash": "222e04482b7344625d86760d0340d27e08121c3996f3f49e20c013cd7f60a06b",
    "timestamp": "2026-12-15T20:57:24.693Z",
    "signature": "zuWnf8q3TQCjiCZEv0AA1B7u-C194io9ha7Q-h5d_NZaJPk5IquRgkgcAxeUFnGNVeITiVfRJLd3inS7id9YVw",
    "compactProof": "H4sIAAAAAAAAA63QsU7DMBDG8Xe5OUVnn32OvXWjC6JVkVCXyrHPJVKbhsSBAfHuCEW8Ads3_T7p_wXxIkPdZQjrClXmupmWYZAJGuiHcamPcX6DAEUJKRsto2MqKXlmZX2Xo_joWiJKJvvivWNOlksXO6dQxeg6KsVFBw3cl_qv3jjJx0GS9OMfqrUWNKbVnSNjWNvcsmPMSAazdoKt0iqR91yoGC8aEypK2RXGiNxBA9MKrk1kPLPsrX9ZTluzf6Wjf647ZQ5baGCWdwi6gdrfZK7xNv7-o-aN0htljxqDdUGbB_Z0ggbq_X59ijeBAJ9TX-Vc-qvA9w_Gye-SgwEAAA"
  },
  "seq": 2,
  "head": "a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5",
  "agentId": "agent:test-runner",
  "publicKey": {
    "key_ops": [
      "verify"
    ],
    "ext": true,
    "kty": "EC",
    "x": "eETNO2WozRMF9BgeWYw2SiX5I8qdh8VdariqvDoajFU",
    "y": "nf5jsIVDSaQRsjB20-6Km27aeCvCvOqZaWSVbur6QDI",
    "crv": "P-256"
  },
  "note": "output hashed, not stored",
  "outputHashEcho": "f1e315a560763fcc966159bdae9a78333c4d9f99766c56fbab7101aa7b

### aegis_verify_chain (own chain)
{
  "valid": true,
  "verified": 2,
  "total": 2,
  "tamperedAt": null,
  "steps": [
    {
      "step": 1,
      "status": "VALID",
      "reason": "signature verified · chain link intact",
      "receiptId": "aep_CB6Kcvwki93Wa8_B2IESFA",
      "toolName": "execute_payment",
      "hash": "222e04482b7344625d86760d0340d27e08121c3996f3f49e20c013cd7f60a06b"
    },
    {
      "step": 2,
      "status": "VALID",
      "reason": "signature verified · chain link intact",
      "receiptId": "aep_6eQ59UuZA4QX3T9PtI14RA",
      "toolName": "write_file",
      "hash": "a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5"
    }
  ],
  "head": "a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5",
  "thumbprint": "a9871fd1ff79fcc22f57b824399d0e3c05d318aa7b9aced2393e1cbae5d42414"
}

### aegis_verify_chain (tampered step 1)
{
  "valid": false,
  "verified": 0,
  "total": 2,
  "tamperedAt": 1,
  "steps": [
    {
      "step": 1,
      "status": "TAMPER DETECTED",
      "reason": "signature does not match the receipt body (fields changed after signing)",
      "receiptId": "aep_CB6Kcvwki93Wa8_B2IESFA",
      "toolName": "execute_payment",
      "hash": null
    }
  ],
  "head": null,
  "thumbprint": "a9871fd1ff79fcc22f57b824399d0e3c05d318aa7b9aced2393e1cbae5d42414"
}

### aegis_verify_chain (wrong expectHead)
{
  "valid": false,
  "verified": 2,
  "total": 2,
  "tamperedAt": null,
  "steps": [
    {
      "step": 1,
      "status": "VALID",
      "reason": "signature verified · chain link intact",
      "receiptId": "aep_CB6Kcvwki93Wa8_B2IESFA",
      "toolName": "execute_payment",
      "hash": "222e04482b7344625d86760d0340d27e08121c3996f3f49e20c013cd7f60a06b"
    },
    {
      "step": 2,
      "status": "VALID",
      "reason": "signature verified · chain link intact",
      "receiptId": "aep_6eQ59UuZA4QX3T9PtI14RA",
      "toolName": "write_file",
      "hash": "a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5"
    }
  ],
  "head": "a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5",
  "thumbprint": "a9871fd1ff79fcc22f57b824399d0e3c05d318aa7b9aced2393e1cbae5d42414",
  "anchorMismatch": true,
  "expectedHead": "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef"
}

### aegis_anchor_head (file)
{
  "anchored": true,
  "head": "a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5",
  "backend": "file",
  "reference": {
    "path": "/tmp/aegis-witness-test.log",
    "at": "2026-12-15T20:57:24.702Z"
  },
  "verify": "pass expectHead=a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5 to aegis_verify_chain, or run verify-cli.mjs --expect-head a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5"
}

### aegis_anchor_head (rfc3161)
{
  "anchored": true,
  "head": "a89d4eb02fa0cd96f685dd2a7e819f73ffabb0328b6c18320897fac1cb4409b5",
  "backend": "rfc3161",
  "reference": {
    "url": "https://freetsa.org/tsr",
    "at": "2026-12-15T20:57:24.818Z",
    "granted": true,
    "tokenBytes": 958,
    "token": "MIIDuQYJKoZIhvcNAQcCoIIDqjCCA6YCAQMxDzANBglghkgBZQMEAgMFADCCAZMGCyqGSIb3DQEJEAEEoIIBggSCAX4wggF6AgEBBgQqAwQBMDEwDQYJYIZIAWUDBAIBBQAEIJgFNTnUqQE+4CtYFVpHQIWxt1TRPUu5nFdB0n4tTC/L..."   // 957-byte token, truncated here for length; the live run printed it in full

### witness file
```

## What this run proves

- The server speaks MCP over stdio: `initialize`, `tools/list` and `tools/call` all answer.
- The three tools are listed and callable.
- Two receipts chain and verify (2/2 VALID).
- One altered `outputHash` is caught at step 1: "signature does not match the receipt body (fields changed after signing)".
- A wrong `expectHead` sets `anchorMismatch: true`.
- The file anchor appends a witness line, and the RFC 3161 authority granted a timestamp and returned a 957-byte token.

## Limits in v0.1 — read before relying on this server

- **The chain does not survive a restart.** Each run starts a fresh chain at `GENESIS` with a new key pair.
  What carries continuity between runs is the witness file (`AEGIS_ANCHOR_FILE`): it keeps every head that was
  anchored, so a later verifier can prove which chain existed at which time. Persisting the chain and the key
  across restarts is a v0.2 item.
- **The RFC 3161 token is recorded, not verified.** The server stores the token the authority returned and
  reports `granted`, but v0.1 does not verify the CMS signature inside that token, and neither does the
  verifier. Treat it as an external record of the head, not as a validated timestamp until that check ships.
- **Keys are generated in memory per process.** Nothing is written to disk, so a chain from a previous run
  cannot be continued by a later one without the rotation flow in `packages/core/rotation.mjs`.
