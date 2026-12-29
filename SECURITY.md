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

- **Zero-egress boundary**: Enforced via `Content-Security-Policy: default-src 'none'; ...`, `COOP: same-origin`, `COEP: require-corp`, `CORP: same-origin`, and `Referrer-Policy: no-referrer` in [apps/web/public/_headers](apps/web/public/_headers).
- **Zero browser storage writes**: v1 writes nothing to `localStorage`, `sessionStorage`, or `IndexedDB` (Cache Storage is used strictly by the Service Worker for static app/WASM/model assets).
- **Secret Locker (`/lock`)**: Uses `SLK1` v1 AAD-authenticated `AES-256-GCM` with `Argon2id` key derivation (`hash-wasm`) in an ephemeral Web Worker; `#fragment` payloads are never transmitted in HTTP requests. See [ADR-0005](docs/adr/0005-secret-locker-v1-envelope.md).
- **Out of scope**: Compromised browser extensions, local device malware, or physical access to an unlocked device.
