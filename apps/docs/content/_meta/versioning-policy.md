---

description: "How QNSI versions APIs and published packages, why only the latest package release is supported, and why past releases stay published."
title: Versioning Policy
version: 0.1.0
last_updated: 2026-12-15
copyright: © 2025 HEOSSI. All rights reserved.
---

# Versioning Policy

QNSI APIs use path-based versioning (e.g., `/v1/`).

## Stability guarantees

- **Stable**: No breaking changes within a major version
- **Beta**: May change with notice
- **Alpha**: Experimental, may change without notice

## API version lifecycle

This section applies to API versions (path prefixes such as `/v1/`) served by QNSI Cloud.

1. New API versions are introduced alongside existing versions
2. Deprecated API versions receive security fixes only
3. End-of-life API versions stop being served after the deprecation period (see the Deprecation Policy for notice periods)

## Published package versions

QNSI publishes client packages to public registries: the language SDKs (npm, PyPI, Go modules, crates.io, Maven Central, Swift Package Manager), the MCP server (npm and the Official MCP Registry) and the VS Code extension (Visual Studio Marketplace and Open VSX).

### Past releases stay published

Every released package version remains available in its registry, together with its GitHub release, signed artifacts, checksums and SBOM. We do not unpublish, delete or hide a release because a newer one exists. This keeps pinned installs working, lets you reproduce exactly what you ran on a given date, and keeps each release's published evidence verifiable.

Registries and directories show the newest release as "latest". Older releases remain available for anyone who pins them.

### Supported package versions

Only the latest release of each package is supported. Every fix, including every security fix, ships in a new release and is not backported to earlier releases. Earlier releases stay published but are unsupported: upgrade to the latest release to receive fixes.

### Deprecating a specific release

A release is marked deprecated only when it has a known security vulnerability or a defect that makes it unsafe or unusable. The deprecation notice names the issue and the release that fixes it, using the registry's own mechanism (for example, `npm deprecate` or a `deprecated` status in the Official MCP Registry). A deprecated release stays installable so existing pins do not break.

Go module version tags are never deleted or moved, because the Go module proxy and checksum database depend on them.
