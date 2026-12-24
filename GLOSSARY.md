# Privacy Web Suite

A collection of client-side, zero-cloud web utilities that execute entirely in the user's browser under a shared minimalist interface.

## Language

**Suite**:
The overall product and brand housing the collection of browser-based utilities under a unified experience.
_Avoid_: Platform, ecosystem, collection

**Shell**:
The minimal shared user interface foundation across the **Suite** that provides design tokens, shared interaction primitives, quiet links to the **Suite** index and trust disclosure, offline/update cues, and manual error diagnostics—without cross-**Tool** chrome or global settings.
_Avoid_: Chrome, frame, wrapper, host app

**Tool**:
An individual single-purpose utility inside the **Suite** that stands on its own like a focused, independent web app while sharing the **Suite**'s minimalist **Shell** and signature style.
_Avoid_: App, utility, applet, widget

**Stateless Tool**:
A **Tool** that transforms user-supplied input locally in the browser and outputs a result without persisting a long-lived user dataset across sessions.
_Avoid_: Pure tool, converter, ephemeral utility

**Stateful Tool**:
A **Tool** that persists user-authored records across sessions in local browser storage and therefore requires explicit data ownership flows such as export and import.
_Avoid_: Local app, database tool, workspace app
