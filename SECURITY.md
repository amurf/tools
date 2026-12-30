# Security Policy

**amrf/Tools** runs 100% locally in the user's browser with zero backend services, zero accounts, and a strict zero-egress Content Security Policy. Because Tools process untrusted local files (PDFs, images, video, encrypted envelopes) and `/lock` performs client-side cryptography, we take security and privacy reports seriously.

## Supported Versions

Only the latest release deployed at `https://tools.amrf.dev` (and `main`) is actively maintained and supported with security fixes.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

1. **Preferred**: Use [GitHub Private Vulnerability Reporting](https://github.com/amurf/tools/security/advisories/new) on this repository.
2. **Fallback**: Email `self@amrf.dev` with a clear description, reproduction steps, and impact assessment.

### What to include

- Affected Tool route or component (for example `/lock`, `/pdf`, CSP headers, or a specific Engine/WASM parser)
- Browser, OS, and version
- Minimal reproduction steps or proof-of-concept payload (never include sensitive personal files or real secrets)

### Response Expectations

This is a solo-maintained open-source project. You can expect an acknowledgement within **7 days** and a coordinated disclosure timeline once a fix is verified.

## Security Guarantees & Threat Model

- **Zero-egress boundary & browser permissions**: Enforced via `Content-Security-Policy: default-src 'none'; ...`, `COOP: same-origin`, `COEP: require-corp`, `CORP: same-origin`, `Referrer-Policy: no-referrer`, and `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()` in [apps/web/public/_headers](apps/web/public/_headers).
- **Zero browser storage writes & validated Cache Storage**: v1 writes nothing to `localStorage`, `sessionStorage`, or `IndexedDB`. Cache Storage is used strictly for static **Tool** pages and on-demand WASM/**Heavy Asset** payloads, validated against redirects, `Content-Type`, non-empty bodies, and WASM magic bytes (with `Content-Encoding` stripped before caching).
- **Closed-catalogue manual diagnostics**: **"Copy debug info"** and **"Report on GitHub"** resolve `message` strictly from a closed `errorCode → static message` catalogue in `@tools/core`, excluding filenames, `#fragments`, EXIF data, and runtime error strings by construction. See [ADR-0008](docs/adr/0008-closed-catalogue-diagnostics.md).
- **Secret Locker (`/lock`)**: Uses `SLK1` v1 AAD-authenticated `AES-256-GCM` with `Argon2id` key derivation (`hash-wasm`) in an ephemeral Web Worker, 60-bit generated passphrases, bounded KDF parameters, and a `16 MiB` text-link decompression **Hard Ceiling**; `#fragment` payloads are never transmitted in HTTP requests. See [ADR-0005](docs/adr/0005-secret-locker-v1-envelope.md).
- **Supply-chain & CI hardening**: External GitHub Actions in workflows and composite actions are pinned to immutable 40-character commit SHAs with minimal `contents: read` permissions and `--ignore-scripts` enforced on `npm install` invocations.
- **Out of scope**: Compromised browser extensions, local device malware, or physical access to an unlocked device.
