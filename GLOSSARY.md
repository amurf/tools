# amrf/Tools

A zero-cloud **Suite** of client-side web utilities that execute entirely in the user's browser under a shared minimalist interface.

## Language

**Suite**:
The overall product—publicly branded **amrf/Tools**—housing the browser-based **Tools** under a unified experience.
_Avoid_: Platform, ecosystem, collection

**Shell**:
The minimal shared user interface foundation across the **Suite** that provides design tokens, shared interaction primitives, quiet trust disclosure, offline/update cues, and manual error diagnostics—without cross-**Tool** chrome or global settings.
_Avoid_: Chrome, frame, wrapper, host app

**Tool**:
An individual single-purpose utility inside the **Suite** that stands on its own like a focused, independent web app while sharing the **Suite**'s minimalist **Shell** and signature style.
_Avoid_: App, utility, applet, widget

**Workbench**:
The unified two-stage user interface of a **Tool**—moving from initial file or data intake to an active stage, inspector, and one-click export surface—built from shared **Shell**-excluded UI primitives.
_Avoid_: Workspace, editor view, tool shell

**Stateless Tool**:
A **Tool** that operates locally in the browser without persisting user data in browser storage across sessions—whether transforming user-supplied input or authoring output backed by user-owned local files.
_Avoid_: Pure tool, converter, ephemeral utility

**Stateful Tool**:
A **Tool** that persists user-authored records across sessions in local browser storage and therefore requires explicit data ownership flows such as export and import.
_Avoid_: Local app, database tool, workspace app

**Tool Category**:
A static grouping on the **Suite** index that organizes **Tools** by domain without introducing cross-**Tool** navigation chrome.
_Avoid_: Workspace, folder, module group

**Engine**:
A shared, on-demand processing capability reused by multiple **Tools** without entering the **Shell** or creating dependencies between sibling **Tools**.
_Avoid_: Shared library, utility, plugin

**Heavy Asset**:
A large on-demand data or runtime payload that a **Tool** fetches only when needed and excludes from the **Suite**'s default offline warm-up unless explicitly opted into.
_Avoid_: Model blob, precache asset, bundle
