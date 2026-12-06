# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `lambda` template: the MCP server on AWS Lambda behind a Function URL, with Terraform and an optional Cognito test pool.

## [0.1.1] - 2026-12-06

### Changed

- Releases publish through npm trusted publishing with staged approval, no stored token.
- The npm package now ships its README, LICENSE and repository metadata.

## [0.1.0]

### Added

- `basic` template: stdio MCP server with example tools, a resource and a prompt, tested through a real MCP client.
- `http` template: stateless streamable HTTP server with bring-your-own-auth (none, API key, OIDC/JWT, custom provider) and origin/host checks.
- `--guardrails --owner <login>` flag to opt a new project into Rollcage.
