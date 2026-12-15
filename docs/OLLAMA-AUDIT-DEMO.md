# Ollama agent audit — what was run, and what was not

`integrations/ollama-agent-audit.mjs` puts AEGIS receipts on a local model's tool calls. This page records the
real run, and states plainly what part of it was simulated.

## The honest part first

**No language model was run.** Ollama is not installed in the environment where this was built and tested
(`which ollama` finds nothing, `http://localhost:11434/api/tags` refuses the connection), and no model was
downloaded. The demo therefore starts a small local HTTP server that speaks Ollama's `/api/chat` response
shape and returns scripted tool calls. That server is a stand-in for the model.

**What is real:** the tool executions (a live `os` reading, a real JSON ledger file read from disk), the
receipts, the hash chain, the file anchor and the verification. Those come from the real AEGIS code running
over the real tool calls. Only the model's decisions are scripted.

**What is not proven here:** that a real Ollama model picks these tools correctly, or that its tool-call JSON
survives a real round trip. That needs a machine with Ollama and a pulled model.

## Run it against a real model

```bash
ollama pull llama3.2
OLLAMA_BASE_URL=http://localhost:11434 node integrations/ollama-agent-audit.mjs --model llama3.2
```

With `OLLAMA_BASE_URL` set, the stand-in is not started and the same loop talks to the real endpoint. Nothing
else in the file changes.

## What gets signed

Two tools, both wrapped by `wrapTool`:

| Tool | What it does |
| --- | --- |
| `system_status_check` | reads load average, uptime and memory use from the machine it runs on |
| `local_ledger_query` | reads one account's balance out of a real JSON ledger file |

Each call emits an ECDSA P-256 receipt over the SHA-256 of its input and of its output, chained to the
previous receipt. The conversation, the system prompt and the raw tool payloads never enter a receipt; only
their hashes do. That is what lets the transcript be readable while the evidence stays payload-free.

## The run

Command: `node integrations/ollama-agent-audit.mjs`

```text
=== AEGIS-Evidence · Ollama agent audit ===
MODEL: none. This run uses a local stand-in that speaks Ollama's /api/chat shape. No model was downloaded or executed.
ledger: /tmp/aep-ollama-ZJjObz/ledger.json

goal: Check the machine status, then tell me the ops-main balance.

  step 1: assistant returned 1 tool call(s)
  step 1: ran system_status_check -> receipt seq 1
  step 2: assistant returned 1 tool call(s)
  step 2: ran local_ledger_query -> receipt seq 2
  step 3: assistant returned 0 tool call(s)

final answer: SIMULATED MODEL: the host is healthy and ops-main holds 128,450.75 EUR. No real model was run.
loop steps: 3 · tool calls signed: 2

receipts (hashes only — no conversation text, no payloads):
  seq 1  system_status_check  input 44136fa355b3678a...  output e1972f7145e30b76...  prev GENESIS
  seq 2  local_ledger_query   input 7e7416bd9209b03c...  output 1f37037a5206fc70...  prev 47574d2ee4a100c7...

verify: valid=true verified=2/2
  step 1  VALID  system_status_check  signature verified · chain link intact
  step 2  VALID  local_ledger_query  signature verified · chain link intact
head: 1f816cee657b58525cd5f1a1ed6c82ef78fb1849c90c02cb190dd8d388c659f5

anchor: file -> /tmp/aep-ollama-ZJjObz/witness.log at 2026-12-15T22:35:27.890Z
witness line: "2026-12-15T22:35:27.890Z\t1f816cee657b58525cd5f1a1ed6c82ef78fb1849c90c02cb190dd8d388c659f5\tagent:ollama-ops\tollama agent audit demo"
chain written: /tmp/aep-ollama-ZJjObz/chain.json

proof link (1903 chars):
https://zopair.github.io/AEGIS-Evidence/#proof=H4sIAAAAAAAAA6XTWc_yuBkG4P_iY5g6jpeYsxAg7FmAl6UaRY7jhCUbWSDk0_z30dvptOp0WlWqj3zi-3ks3dcPIFQJRsCcun-BP2lgAESi8mYRgdFvt1GRpiITw6KswQCoriyqRkVmA0YAQUSHGhpqZI_QSCcjxH4yOLqAASjbML3JlfqA0Q8gqxcYAXeICP1bRANGTdWqAXioT_CdO_oreKnqFn_AzwPwaD5gBKYWGIAOjEDbhLMJY9JFSbN3vNxe3Ehi5PWmK_fqZk5mmk0maLORNgYD8P00PY_vuoLoYSWrtacqi41T9FjrftU74uK8C1RsveRMA-sBfhmASkl1K5vvLX7898_LIiuFbNyqKGIwAnNcL8zfDzy6LcLWxjfNAH1VUz3nzb1ejce7q2VdZ3a7n9upiVmx3M7G-1TXnGS11YpbOc_s4Wq8zrVoMXkXdyfq586yzsfF25mh7KgFs6jwzN1zCreHZ_Po90f_4Kfnx2y_3md3d55-PWh5OVtf1eeQPzK_URN1Pgv94NuLjx40xp3PLocbfO7JJhP-EldrzcwqekT6yxZLe90VzW4X-YJeWgSr1YNq2_M4Gaar_DM80P2e-xe17o8rpierCTU2QZ_dRW-oV3NqeaM_Ll_t6bLmpzY81u57NfHHb_8Bp8ak8enc8haLdf3edF6v7YskifwJ-vg5Gyc9dZZYlztzAR3aQDZ-ufElREN5J6cYD72TeF6X40MyNU0TDMAtL9tmLuorGAGMNZ3GQick1CkzhKZhKiKNxkwZFHPFcRziWCItVowpQ9eghBTGVJNCxLEhwAAUbfPPPKVxhmKmYaJ0GDIaKg4xR5oecqITxg0Yh7qmRRxFcSSJRCSWxCB6HMaGRpjx3fdKvfzfivT3UHu6ne4WO_CPgv3WKlUGZtEtjK9PbUbZPNpwG-8vO5aAAajVE4y0AahvSS6atlLfxly7kLdeBazqSX5yEWm0DtZSTASa8NBtzOCd4JNDonjuVfaVMrVtnzNpf3XnFjvDrbm96Uuj18P9c-1AvYW9IN_Dmlum6kZk5X-CTNk35KYo0q3IvlepP3WjsqBuRNPWgbwq-e3n_zFz8lqEQ8_rTHji15dX4NyM8iZ3Vt08Nz2nO4TJ3nlYm_Vxnp5gXb6nr3t88m7jVmsj_MITFOX98KFdX9sz3pONvEw2r0t3TQLWSS2tiWtMF-G4k8-0WOzgKYbW8_MgVncpp7tSZOmsrBEvQ--cH3g5XG5fl5NjeuK8HrZzwsqcWx9_457s1eqYeBidRV0sVzJWFqydTOradNkUVb3f5WF5fBpT82Okij31S_zK3HGBZbr5WM5mbxeiTtfRcn2f-U_4uFw8ah0SGkkva5vnRpxt4WbvycSkXqlSfvv0IujosHV1Fb9OQd8Rw3cj9_XmXG4ncwst8Bu-10WA5tnX-724T2dr4WyfeLhsCj6fPoLSI269MGnfuZG-eNu2LTLYh5-Tn5dDvTs_ZWC4Z4cculAuivG_I2OKYY2GEUeQh1CXUIWQaQIbMDSE4ETISFFJZCSZrihUJNRig3JdRbriMcN_RKbFOoM6EwRBGksGBedQgxGBNKQGhcggccyZMLDBlBZjIkVkhIiJWIs0GYbqT5FhRhiOkFJYaBBKhuNI0YiLmBOCeEgjiYwIY0QNrCODYykljyJCDAZJZGD2JzqNjtjdKhkvZ_pznbIrmu96z_xdJ_pXna93v1pkQ-uUDk9xPn4RXre3O352F5w9LHK0a4vH16IfP-dN3qbJcG52WX6mN6spg3vsK1h8zOj4lZQ6nJUEml88a7z_RScjf9CZFlKkQaqiRFXBs1XVB_zy8y-_AuVtxHrfBwAA
```

## The proof link from that run

Opened in a browser against the live playground: the page reported **VALID 2/2**, both steps
"signature verified · chain link intact", and "Nothing was sent anywhere".

```text
https://zopair.github.io/AEGIS-Evidence/#proof=H4sIAAAAAAAAA6XTWc_yuBkG4P_iY5g6jpeYsxAg7FmAl6UaRY7jhCUbWSDk0_z30dvptOp0WlWqj3zi-3ks3dcPIFQJRsCcun-BP2lgAESi8mYRgdFvt1GRpiITw6KswQCoriyqRkVmA0YAQUSHGhpqZI_QSCcjxH4yOLqAASjbML3JlfqA0Q8gqxcYAXeICP1bRANGTdWqAXioT_CdO_oreKnqFn_AzwPwaD5gBKYWGIAOjEDbhLMJY9JFSbN3vNxe3Ehi5PWmK_fqZk5mmk0maLORNgYD8P00PY_vuoLoYSWrtacqi41T9FjrftU74uK8C1RsveRMA-sBfhmASkl1K5vvLX7898_LIiuFbNyqKGIwAnNcL8zfDzy6LcLWxjfNAH1VUz3nzb1ejce7q2VdZ3a7n9upiVmx3M7G-1TXnGS11YpbOc_s4Wq8zrVoMXkXdyfq586yzsfF25mh7KgFs6jwzN1zCreHZ_Po90f_4Kfnx2y_3md3d55-PWh5OVtf1eeQPzK_URN1Pgv94NuLjx40xp3PLocbfO7JJhP-EldrzcwqekT6yxZLe90VzW4X-YJeWgSr1YNq2_M4Gaar_DM80P2e-xe17o8rpierCTU2QZ_dRW-oV3NqeaM_Ll_t6bLmpzY81u57NfHHb_8Bp8ak8enc8haLdf3edF6v7YskifwJ-vg5Gyc9dZZYlztzAR3aQDZ-ufElREN5J6cYD72TeF6X40MyNU0TDMAtL9tmLuorGAGMNZ3GQick1CkzhKZhKiKNxkwZFHPFcRziWCItVowpQ9eghBTGVJNCxLEhwAAUbfPPPKVxhmKmYaJ0GDIaKg4xR5oecqITxg0Yh7qmRRxFcSSJRCSWxCB6HMaGRpjx3fdKvfzfivT3UHu6ne4WO_CPgv3WKlUGZtEtjK9PbUbZPNpwG-8vO5aAAajVE4y0AahvSS6atlLfxly7kLdeBazqSX5yEWm0DtZSTASa8NBtzOCd4JNDonjuVfaVMrVtnzNpf3XnFjvDrbm96Uuj18P9c-1AvYW9IN_Dmlum6kZk5X-CTNk35KYo0q3IvlepP3WjsqBuRNPWgbwq-e3n_zFz8lqEQ8_rTHji15dX4NyM8iZ3Vt08Nz2nO4TJ3nlYm_Vxnp5gXb6nr3t88m7jVmsj_MITFOX98KFdX9sz3pONvEw2r0t3TQLWSS2tiWtMF-G4k8-0WOzgKYbW8_MgVncpp7tSZOmsrBEvQ--cH3g5XG5fl5NjeuK8HrZzwsqcWx9_457s1eqYeBidRV0sVzJWFqydTOradNkUVb3f5WF5fBpT82Okij31S_zK3HGBZbr5WM5mbxeiTtfRcn2f-U_4uFw8ah0SGkkva5vnRpxt4WbvycSkXqlSfvv0IujosHV1Fb9OQd8Rw3cj9_XmXG4ncwst8Bu-10WA5tnX-724T2dr4WyfeLhsCj6fPoLSI269MGnfuZG-eNu2LTLYh5-Tn5dDvTs_ZWC4Z4cculAuivG_I2OKYY2GEUeQh1CXUIWQaQIbMDSE4ETISFFJZCSZrihUJNRig3JdRbriMcN_RKbFOoM6EwRBGksGBedQgxGBNKQGhcggccyZMLDBlBZjIkVkhIiJWIs0GYbqT5FhRhiOkFJYaBBKhuNI0YiLmBOCeEgjiYwIY0QNrCODYykljyJCDAZJZGD2JzqNjtjdKhkvZ_pznbIrmu96z_xdJ_pXna93v1pkQ-uUDk9xPn4RXre3O352F5w9LHK0a4vH16IfP-dN3qbJcG52WX6mN6spg3vsK1h8zOj4lZQ6nJUEml88a7z_RScjf9CZFlKkQaqiRFXBs1XVB_zy8y-_AuVtxHrfBwAA
```

The link is a gzip + base64url copy of the chain document (`aep`, `agentId`, `exportedAt`, `publicKey`,
`receipts`), so it verifies without a server. It carries no conversation text.

## Verify the same chain offline

The run also writes `chain.json` and a witness file:

```bash
node packages/verifier/verify-cli.mjs chain.json --expect-head <head>
```

`--expect-head` is the anchor: it is what catches a truncated tail that a bare chain cannot see.
