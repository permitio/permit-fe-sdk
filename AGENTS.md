# Working in permit-fe-sdk

- Use the Node version in `.nvmrc`, pnpm from `package.json` and the shared workspace lockfile.
  Audit before installing with `pnpm audit --audit-level=moderate`, then run
  `pnpm install --frozen-lockfile --ignore-scripts`.
- `src/` contains the browser client. Keep user state isolated, default to denying unknown
  decisions and never log credentials. `demo_server/` is a local example.
- Keep request and response examples in `README.md` aligned with the tests. Exercise allow,
  deny and malformed responses. Use the returned client for each user session.
- Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` and `pnpm build`.
  Run `pnpm exec prek run --all-files` for the repository checks.
- For workflow edits run `node --test .github/scripts/*.test.ts`. Use
  `node .github/scripts/slack-previews.ts` to inspect messages offline. Do not post test messages
  to real webhooks or commit generated previews.
- Leave publishing and version changes for a separate maintainer-approved release.
  See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
