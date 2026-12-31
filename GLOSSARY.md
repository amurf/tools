# amrf/Tools

Zero-cloud, client-side web utilities that execute entirely in the user's browser under a shared minimalist interface.

## Language

**amrf/Tools**:
The overall product housing all browser-based **Tools** under a unified minimalist experience.
_Avoid_: Suite, platform, ecosystem, collection

**Shell**:
The minimal shared user interface foundation across **amrf/Tools** that provides design tokens, shared interaction primitives, quiet trust disclosure, offline/update cues, and manual error diagnostics—without cross-**Tool** chrome or global settings.
_Avoid_: Chrome, frame, wrapper, host app

**Tool**:
An individual single-purpose utility in **amrf/Tools** that stands on its own like a focused, independent web app while sharing **amrf/Tools**' minimalist **Shell** and signature style.
_Avoid_: App, utility, applet, widget

**Workbench**:
The working user interface of a **Tool**—either progressing from file intake into an active stage or opening directly into an authoring and live-preview surface, paired with contextual controls and one-click export—outside the initial **Shell**.
_Avoid_: Workspace, editor view, tool shell

**Stateless Tool**:
A **Tool** that operates locally in the browser without persisting user data in browser storage across sessions—whether transforming user-supplied input or authoring output backed by user-owned local files.
_Avoid_: Pure tool, converter, ephemeral utility

**Stateful Tool**:
A **Tool** that persists user-authored records across sessions in local browser storage and therefore requires explicit data ownership flows such as export and import.
_Avoid_: Local app, database tool, workspace app

**Tool Category**:
A static grouping on the **amrf/Tools** index that organizes **Tools** by domain without introducing cross-**Tool** navigation chrome.
_Avoid_: Workspace, folder, module group

**Engine**:
A shared, on-demand processing capability reused by multiple **Tools** without entering the **Shell** or creating dependencies between sibling **Tools**.
_Avoid_: Shared library, utility, plugin

**Heavy Asset**:
A large on-demand data or runtime payload that a **Tool** fetches only when needed and excludes from **amrf/Tools**' default offline warm-up unless explicitly opted into.
_Avoid_: Model blob, precache asset, bundle

**Guardrail**:
A soft, user-overridable warning in a **Tool** that flags a large input workload before processing so the user can protect device responsiveness or explicitly continue.
_Avoid_: Hard limit, block, validation error

**Hard Ceiling**:
A non-overridable safety bound in a **Tool** or **Engine** that refuses an untrusted protocol payload or asset exceeding safe format or browser-hardware limits.
_Avoid_: Soft warning, guardrail, quota
