---
title: "Core Concepts"
description: "The mental model behind mobile-automator: the agent/mauto/mobile-mcp contract, pulled-on-demand skills, and cross-session memory."
---

# Core Concepts

mobile-automator is a host-agnostic `mauto` CLI: an AI agent decides what to do, deterministic verbs perform the actions, and the mobile-mcp engine drives the device. These pages explain each part of that split and how it changes the way tests are written and run.

- [Architecture Overview](architecture.md) — The three-layer contract, system components, data flow, state management, design decisions, and extensibility.
- [How Skills Work](skills.md) — How `mauto init` installs native Agent Skills per host and how guide content is customized with project knowledge at emit time.
- [Cross-Session Memory](memory.md) — The run-history, app-knowledge, and preferences kinds, and how the agent uses them across sessions.

Ready to run something instead? Start with [Quick Start](../getting-started/quick-start.md).
