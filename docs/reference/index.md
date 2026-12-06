---
title: "Reference & Schemas"
description: "Reference index for Greenlight: CLI verbs, assertion and action types, scenario and result schemas, internal engine, telemetry, stability, and iOS verification."
---

# Reference Documentation

Exact specifications for the `glight` surface, the scenario format, the assertion catalog, and the result format. Pick the page that answers your question.

- [CLI Verbs](cli-verbs.md) — Every `glight` verb and the uniform `{ok,data,error,hint,schema_version}` envelope.
- [Assertion Types](assertions.md) — All 27 assertion types, with examples and which are mechanical versus agent-judged.
- [Test Scenario Schema](schema.md) — The complete scenario structure: steps, 20 action types, variables, conditions, and retries.
- [Subscenarios](subscenarios.md) — Reusable blocks of steps with typed inputs and outputs, called with `run_scenario`.
- [Test Result Schema](result-schema.md) — Result file structure, statuses, assertion outcomes, and observation categories.
- [Internal Engine (mobile-mcp)](mcp-tools.md) — The `mobile_*` primitives that `glight` verbs wrap; not the agent-facing API.
- [Telemetry & Privacy](telemetry.md) — What `glight` collects only if you opt in, field by field.
- [Stability Promise](stability.md) — What 1.0 freezes, what counts as breaking, and the deprecation path.
- [iOS Support & Verification](ios-verification.md) — What CI verifies on iOS simulators and what remains manual.

New to scenarios? Read [Test Scenario Schema](schema.md) first, then [Assertion Types](assertions.md). For cross-session learning, see [Memory](../concepts/memory.md).
