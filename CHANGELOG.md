# Changelog

All notable changes to **amrf/Tools** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2027-01-02

### Added

- Initial public open-source release of **amrf/Tools** (`https://tools.amrf.dev`) shipping zero-cloud, offline-ready **Stateless Tools**:
  - **PDF**: `/pdf`, `/pdf-compress`, `/pdf-to-image`, `/pdf-to-md`, `/sign`, `/fill`
  - **Documents & Text**: `/invoice`, `/resume`, `/ocr`
  - **Images & Photos**: `/compress`, `/edit`, `/passport`, `/stitch`, `/scan`, `/bg`
  - **Video**: `/gif`, `/video`
  - **Privacy & Security**: `/lock` (frozen `SLK1` v1 AAD-authenticated AES-256-GCM + Argon2id envelope; see [ADR-0005](docs/adr/0005-secret-locker-v1-envelope.md))
- Pure-static `vite-ssg` + offline PWA build with strict `CSP`, `COOP`, `COEP`, `CORP`, and `Referrer-Policy` headers, two-tier offline warm-up on `/about`, static `404.html`, `robots.txt`, `sitemap.xml`, per-route canonical/Open Graph metadata, and scrubbed manual diagnostics.
- Open-source launch pack: MIT `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md` with zero-cloud verification guide, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, GitHub funding config, and GitHub issue templates.

[Unreleased]: https://github.com/amurf/tools/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/amurf/tools/releases/tag/v1.0.0
