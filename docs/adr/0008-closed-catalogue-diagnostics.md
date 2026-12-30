---
status: accepted
---

# Closed error-code message catalogue for exported diagnostics instead of free-form string scrubbing

**amrf/Tools**' manual diagnostics (**"Copy debug info"** and **"Report on GitHub"** in `DiagnosticsBanner`) promise that filenames, paths, URL `#fragments`, EXIF coordinates, stack traces, passphrases, and arbitrary user strings can never leave the screen. Scrubbing caller-supplied free-form `message` strings with regexes is structurally porous—multi-word filenames with spaces, new media extensions, mobile `/sdcard/` paths, decimal GPS coordinates, or unexpected parser `Error.message` text can slip past denylist patterns. We separate local on-screen error feedback (`DiagnosticsBanner`'s `:description` prop, which never leaves the DOM) from exported diagnostics (`buildDiagnosticsReport()`), removing free-form caller `message` acceptance so `report.message` resolves exclusively from a closed `errorCode → static message` catalogue in `@tools/core`.

## Considered Options

- **Expand regex scrubbing over free-form `DiagnosticsInput.message`:** Preserves arbitrary dynamic error text in bug reports, but turns privacy into an open-ended denylist race against browser and third-party parser error strings.
- **Omit `message` from diagnostics reports altogether:** Eliminates text leakage, but makes human-read bug reports opaque without looking up raw `errorCode` constants in source code.

## Consequences

- Runtime `err.message` strings and user data cannot enter copied debug Markdown or pre-filled GitHub issue URLs by construction; existing sanitizer regexes and property-based fuzz tests remain only as defense-in-depth on `errorCode` and environment labels.
- Every **Tool** `errorCode` wired to `DiagnosticsBanner` must be registered in `@tools/core`'s closed diagnostic message catalogue (enforced by unit tests across all **Tools**), while unrecognized codes fall back to a fixed generic static string.
