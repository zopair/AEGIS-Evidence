# Test fixtures

`freetsa-token.tsr` is a real RFC 3161 timestamp token, granted by freetsa.org on
2026-12-16 for this chain head:

    edcc9a685e16b86acda9cc5dd55295d6a015aac53414d2ee842582e0a4aea6c8

It is committed so the token parser and the imprint check are tested on every run
without touching the network. Regenerate it with:

    node bin/aegis-timestamp.mjs stamp --chain <chain.json> --out tests/fixtures
