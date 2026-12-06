# Contributing to keystone

Thanks for helping. Keystone scaffolds production-minded [MCP](https://modelcontextprotocol.io) servers, so changes are held to the same bar as the code it generates.

## Setup

```bash
pnpm install
pnpm check && pnpm build && pnpm test
KEYSTONE_E2E=1 pnpm test   # also scaffolds, installs, builds and tests a generated project
```

Requires pnpm and the Node version in `package.json` `engines`.

## Workflow

- Gitflow: branch from `develop` as `feature/<topic>` (or `fix/<topic>`), open a pull request into `develop`. `main` only receives releases.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`). Breaking changes use `!` or a `BREAKING CHANGE:` footer.
- Keep pull requests small and focused. Add or update tests for behavior changes, including generated-project tests when a template changes.
- Update `CHANGELOG.md` under `Unreleased` for user-visible changes.
- Pull requests run CI and the Rollcage guardrails (see `docs/branch-protection.md`). Code owners review `.github/` and `SECURITY.md`.
- Lint and formatting (ESLint, Prettier, strict TypeScript) must pass. Never commit credentials.

## Reporting problems

- Bugs and feature ideas: use the issue templates.
- Security issues: follow [SECURITY.md](SECURITY.md). Do not open a public issue.

By contributing you agree your work is licensed under the MIT license and that you follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Releases

To release, push a `vX.Y.Z` tag on `main` (see `.github/workflows/release.yml`). It publishes through npm trusted publishing: after the workflow stages the version, approve it on npmjs.com. The trusted publisher must be set up for this repo and `release.yml` in the package's npm settings.
