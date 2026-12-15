# AEGIS-Evidence MCP server — minimal runtime image.
# Builds the stdio server only: no tests, no dev tooling, no dependencies to install.
FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY bin ./bin
COPY packages ./packages
COPY spec ./spec
COPY schema ./schema
COPY README.md LICENSE ./

# The server speaks MCP over stdio; it never opens a port.
ENTRYPOINT ["node", "bin/aegis-mcp-server.mjs"]
