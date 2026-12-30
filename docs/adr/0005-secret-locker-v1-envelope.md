---
status: accepted
---

# Secret Locker `SLK1` v1 binary envelope and mobile-safe KDF bounds

Once `v1.0.0` launches, `/lock#<payload>` links, armored text blocks, and `.enc` files become permanent user-owned artifacts that **amrf/Tools** must decrypt backwards-compatibly indefinitely. We freeze the `SLK1` `version = 1` envelope with a 47-byte AAD-authenticated binary header (`magic="SLK1"`, version, kind, `deflate-raw` compression flag, Argon2id params, 16-byte salt, 12-byte IV) over `AES-256-GCM`, brand-neutral `-----BEGIN SECRET LOCKER v1-----` / `-----END SECRET LOCKER v1-----` armor markers, default Argon2id parameters of `32 MiB` memory × `3` iterations × `1` lane, and a 6-word × 1,024-word (`60-bit`) rejection-sampled CSPRNG passphrase generator. On decryption, `parseEnvelopeHeader` enforces a strict KDF **Hard Ceiling** (`<= 128 MiB`, `<= 16` iterations, `<= 4` parallelism, and `memoryKiB * iterations <= 1 GiB-pass`), `openBinaryEnvelope` enforces a `<= 16 MiB` outer and streaming `deflate-raw` decompression **Hard Ceiling** strictly on `ENVELOPE_KIND_TEXT` (protecting clicked `#fragment` links while leaving local `.enc` file decryption uncapped beyond overridable soft **Guardrails** so users can never be locked out of large encrypted files), and `unpackFilePayload` strips path separators, Windows reserved names, control characters, and Unicode bidi overrides from decrypted filenames while serving download `Blob` URLs strictly as `application/octet-stream`.

## Considered Options

- **Higher desktop-oriented Argon2id defaults (`64–128 MiB`) and permissive parse/text-decompression bounds (`512 MiB × 64`, unbounded text-link `DecompressionStream`):** Risks silent iOS Safari Jetsam tab kills during key derivation and allows authenticated `deflate-raw` zip bombs in clicked `#fragment` links to OOM-crash recipient tabs.
- **Hard-capping `.enc` (`ENVELOPE_KIND_FILE`) decryption bytes:** Risks locking a user out of decrypting a large `.enc` archive they encrypted locally after overriding the soft file-size **Guardrail**.
- **5-word × 256-word (`40-bit`) generated passphrases:** Too narrow a margin against rented GPU clusters given mobile-safe `32 MiB × 3` Argon2id parameters if a `#fragment` URL leaks in chat logs.
- **Brand-coupled armor markers (`-----BEGIN AMRF TOOLS SECRET v1-----`):** Couples long-lived encrypted text blocks to a domain/brand name rather than the format itself.

## Consequences

- `SLK1` `version = 1` decoding (binary header layout, AAD binding, `deflate-raw` decompression, and `-----BEGIN SECRET LOCKER v1-----` armor) must remain supported across all future releases.
- Any future cryptographic upgrade (e.g., stronger default KDF or streaming chunked encryption) must increment `ENVELOPE_VERSION` (`version = 2`) while preserving full `version = 1` read support.
- `parseEnvelopeHeader` KDF bounds and the `16 MiB` `ENVELOPE_KIND_TEXT` decompression **Hard Ceiling** intentionally cap hostile clicked links; do not raise Argon2id parse limits without re-verifying memory headroom on real iOS Safari devices.
- Opening a `/lock#<payload>` URL scrubs `window.location.hash` via `history.replaceState` immediately upon successful unlock and on route dispose (preserving browser refresh prior to unlock without leaving ciphertext fragments in the address bar afterwards).
