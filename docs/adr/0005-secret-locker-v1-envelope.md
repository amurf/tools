---
status: accepted
---

# Secret Locker `SLK1` v1 binary envelope and mobile-safe KDF bounds

Once `v1.0.0` launches, `/lock#<payload>` links, armored text blocks, and `.enc` files become permanent user-owned artifacts that **amrf/Tools** must decrypt backwards-compatibly indefinitely. We freeze the `SLK1` `version = 1` envelope with a 47-byte AAD-authenticated binary header (`magic="SLK1"`, version, kind, `deflate-raw` compression flag, Argon2id params, 16-byte salt, 12-byte IV) over `AES-256-GCM`, brand-neutral `-----BEGIN SECRET LOCKER v1-----` / `-----END SECRET LOCKER v1-----` armor markers, and default Argon2id parameters of `32 MiB` memory × `3` iterations × `1` lane. On decryption, `parseEnvelopeHeader` enforces a strict DoS ceiling (`<= 128 MiB`, `<= 16` iterations, `<= 4` parallelism, and `memoryKiB * iterations <= 1 GiB-pass`) and `unpackFilePayload` strips path separators, control characters, and Unicode bidi overrides from decrypted filenames.

## Considered Options

- **Higher desktop-oriented Argon2id defaults (`64–128 MiB`) and permissive parse bounds (`512 MiB × 64`):** Risks silent iOS Safari Jetsam tab kills during key derivation inside an ephemeral WASM worker and allows crafted links to freeze mobile devices.
- **Brand-coupled armor markers (`-----BEGIN AMRF TOOLS SECRET v1-----`):** Couples long-lived encrypted text blocks to a domain/brand name rather than the format itself.

## Consequences

- `SLK1` `version = 1` decoding (binary header layout, AAD binding, `deflate-raw` decompression, and `-----BEGIN SECRET LOCKER v1-----` armor) must remain supported across all future releases.
- Any future cryptographic upgrade (e.g., stronger default KDF or streaming chunked encryption) must increment `ENVELOPE_VERSION` (`version = 2`) while preserving full `version = 1` read support.
- `parseEnvelopeHeader` bounds intentionally cap hostile envelopes; do not raise `MAX_ARGON2_MEMORY_KIB` or `MAX_ARGON2_WORK_KIB_PASSES` without re-verifying memory headroom on real iOS Safari devices.
