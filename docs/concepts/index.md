---
title: "Core Concepts"
description: "The mental model behind Greenlight: the agent/glight/mobile-mcp contract, pulled-on-demand skills, and cross-session memory."
---

# Core Concepts

Greenlight is a host-agnostic `glight` CLI: an AI agent decides what to do, deterministic verbs perform the actions, and the mobile-mcp engine drives the device. These pages explain each part of that split and how it changes the way tests are written and run.

- [Architecture Overview](architecture.md) — The three-layer contract, system components, data flow, state management, design decisions, and extensibility.
- [How Skills Work](skills.md) — How `glight init` installs native Agent Skills per host and how guide content is customized with project knowledge at emit time.
- [Cross-Session Memory](memory.md) — The run-history, app-knowledge, and preferences kinds, and how the agent uses them across sessions.

Ready to run something instead? Start with [Quick Start](../getting-started/quick-start.md).
