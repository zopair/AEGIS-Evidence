# AEGIS-Evidence — one small runtime image for both entrypoints.
# Node 20 plus openssl (needed only to verify RFC 3161 tokens) and nothing else:
# no build step, no dependencies to install, no package manager at run time.
#
#   verify a chain directory:
#     docker build -t aegis-verify .
#     docker run --rm -v "$PWD/evidence:/evidence:ro" aegis-verify --dir /evidence
#
#   run the MCP server over stdio:
#     docker run -i --rm --entrypoint node aegis-verify bin/aegis-mcp-server.mjs

FROM node:20-alpine

RUN apk add --no-cache openssl ca-certificates

WORKDIR /app

COPY package.json ./
COPY bin ./bin
COPY packages ./packages
COPY spec ./spec
COPY schema ./schema
COPY README.md LICENSE CHANGELOG.md ./

# The image never needs to write to its own filesystem: chains are mounted.
RUN adduser -D -H aegis && chown -R aegis /app
USER aegis

# The verifier is the default entrypoint. It reads, it never writes.
ENTRYPOINT ["node", "packages/verifier/verify-cli.mjs"]
CMD ["--help"]
