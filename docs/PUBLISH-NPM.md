# Publishing to npm (one minute)

**Status: published.** `@zopair/aegis-evidence@0.2.1` is live on npm (0.2.0 was published first and 0.2.1 fixes
its bin-symlink bug). This file stays as the runbook for the next version.

The package is ready to publish: `package.json` is at 0.1.1, `publishConfig.access` is `public`, `files`
lists exactly what ships, and the `bin` entries are `aegis-verify` and `aegis-mcp-server`. What it does not
have is an npm credential, and that is the only thing standing in the way.

Nothing here has been run. The repository has no npm token and this environment cannot create one.

## The one command

```bash
npm publish --access public
```

Run from the repository root on a machine signed in to the `zopair` npm account. Everything below is the
detail around that command.

## Steps

1. Sign in on the machine that will publish (or create a token at npmjs.com → Access Tokens → Granular or
   Automation, with publish rights on `@zopair`):

   ```bash
   npm login
   ```

2. From the repository root, check what would ship before shipping it:

   ```bash
   npm pack --dry-run
   ```

   Expect: `bin/aegis-mcp-server.mjs`, `packages/core/{aegis-receipt,anchor,rotation}.mjs`,
   `packages/verifier/verify-cli.mjs`, `spec/AEP-v0.1.md`, `schema/receipt.schema.json`, `docs/MCP-SERVER.md`,
   `README.md`, `LICENSE`, `CHANGELOG.md`. No `node_modules`, no tests, no secrets.

3. Publish:

   ```bash
   npm publish --access public
   ```

   If the account has 2FA on writes, npm prints a prompt: rerun with `--otp <six digits>`.

4. Verify it is live:

   ```bash
   npm view @zopair/aegis-evidence version
   npx -y -p @zopair/aegis-evidence aegis-mcp-server
   ```

   The second command should print `aegis-evidence MCP server ready · 3 tools` on stderr and then wait on
   stdin. That is the stdio server running from the published tarball.

5. After it is live, the `npx` form in `README.md` and `docs/MCP-SERVER.md` works as written. Until then the
   absolute path to `bin/aegis-mcp-server.mjs` is the only runnable form, which is why the client configs use it.

## If the package name is taken

`@zopair/aegis-evidence` is a scoped name under the `zopair` account, so it can only be taken by that account.
If the scope does not exist yet, npm creates it on first publish with `--access public`.

## GitHub Packages instead

GitHub Packages needs a `GITHUB_TOKEN` with `packages: write`, which means a workflow or a local token. The
repository has no `.github/workflows` (CI is shipped as `docs/ci-template.yml` because the maintainer token
cannot write workflow files), so the local route is:

```bash
echo "@zopair:registry=https://npm.pkg.github.com" >> ~/.npmrc
echo "//npm.pkg.github.com/:_authToken=$GITHUB_TOKEN" >> ~/.npmrc
npm publish
```

That publishes to GitHub Packages only. npm registry users would not see it, so npm is the better first target.

## What a published version would unlock

- `npx -y @zopair/aegis-evidence aegis-mcp-server` in any MCP client config.
- A real package page for the glama.ai listing, which currently has to point at the repository instead.
