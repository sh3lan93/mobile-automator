---
title: "Greenlight vs raw mobile-mcp: what the layer on top adds"
description: "Greenlight is built on mobile-mcp. Compare an agent driving raw mobile-mcp with Greenlight's saved scenarios: regression checks in CI, the result contract, and measured cost."
---

# Greenlight vs raw mobile-mcp

[mobile-mcp](https://github.com/mobile-next/mobile-mcp) is an MCP server that lets an AI agent drive an Android or iOS device through structured accessibility snapshots or coordinate-based taps. Greenlight is built on it. `glight` pins a mobile-mcp release as its device engine, and every `glight` verb that touches a device goes through it. Without mobile-mcp there would be no Greenlight, and this page is not an argument against it.

The question here is narrower. An agent can already drive a device with raw mobile-mcp: list the elements, tap, swipe, type, take a screenshot. So what does the layer on top add? Mostly one thing: something saved that can run again.

This page is about the device engine. The `glight mcp` command, which serves Greenlight's workflows as MCP prompts, is a different thing and has [its own page](../mobile-mcp.md). The engine's tools are listed in the [MCP tool reference](../reference/mcp-tools.md).

## A regression check needs something to rerun

Most tests are not run once. They run again after a change, in CI on every pull request, or locally before a release, to check that nothing broke.

With raw mobile-mcp, the agent is the test. You describe a goal and the agent carries it out on the device. Nothing is saved that can run in CI or locally to check the flow again. Each run:

- needs an agent, a model API key and the model spend of a new run;
- is a fresh interpretation of the request, so two runs are two different paths through the app;
- ends with a verdict that is the agent's own report.

That report may well be right. The problem is that nothing can rerun it the same way.

With Greenlight, the agent writes the test once. It drives the app through `glight` verbs and saves a JSON scenario in `.glight/scenarios/`, which you commit. From then on, `glight run` or `glight suite` replays that file with no agent and no model call:

- the exit code is the verdict: `0` passed, `6` a test failed, `7` incomplete (an assertion still needs an agent's judgment), `2` the device could not be driven;
- `--junit` writes a JUnit report and `--html` a self-contained HTML report;
- the same file runs every time, on any machine with the device and `glight`.

The repository's own [showcase replay workflow](https://github.com/sh3lan93/glight/blob/main/.github/workflows/showcase-replay.yml) does this weekly in CI, on an Android emulator and an iOS simulator, with no model key. The [GitHub Actions recipe](../ci/github-actions.md) shows how to set up the same job for your app.

| To check the flow again | Greenlight | Raw mobile-mcp |
|---|---|---|
| An agent | No | Yes, every run |
| A model API key | No | Yes, every run |
| The verdict | `glight run`'s exit code | the agent's own report |
| Reports | JUnit and HTML | none |
| The same test each time | yes, the saved scenario | no, a fresh agent interpretation |
| Left in the repo | the scenario JSON | nothing |

The benchmark's [regression section](../case-studies/benchmark.md#as-a-regression-check) sets the two side by side with the measured replays.

## What the layer adds

Apart from the saved file, Greenlight adds a contract around the device calls:

- **A scenario schema.** Steps target visible text and element roles, not coordinates or platform IDs, so a scenario survives a layout change and can run on Android and iOS. `glight validate` checks a scenario before it runs.
- **Semantic actions.** In platform-agnostic mode, `press_back`, `dismiss_keyboard`, `grant_permission`, `deny_permission` and `clear_text` resolve to the right mechanism on each platform at replay time.
- **Assertions with a clear boundary.** Most assertion types are decided mechanically from the element list, one is a screenshot diff against a stored baseline, and the rest are left for an agent to judge. A run that still needs judgment ends `incomplete` with exit `7`, never a silent pass. The split is in [Assertion types](../reference/assertions.md).
- **A uniform envelope.** Every verb returns `{ok, data, error, hint, schema_version}`, with a fixed error kind and exit code, so an agent and a CI job read the same result.
- **Guidance for the agent.** `glight init` installs skills for Claude Code, Cursor, Gemini CLI, GitHub Copilot and OpenAI Agents, and `glight guide` serves the same workflows to any agent with a shell.
- **A stability promise.** The CLI, envelope, schemas and exit codes stay compatible within a major version, with a guard behind each. See [Stability](../reference/stability.md).

## As measured

The [benchmark](../case-studies/benchmark.md) ran the same nine-step watchlist flow both ways, three times each, on one model and one Android emulator.

For a single pass, raw mobile-mcp wins. The median raw run cost $0.09 and 33 s of agent time. The median Greenlight run, which also recorded and saved the scenario, cost $0.14 and 96 s. For one run, raw mobile-mcp was cheaper and about three times faster. Its pass was the agent's own report, and it left nothing to rerun.

Over repeated runs the order changes. The saved scenario replays with no model call, in a median of 18 seconds on the same emulator, so Greenlight pays for the agent once. The raw arm pays for every run. Counting model spend only, Greenlight is cheaper from run two. Counting time, it takes no longer in total from run six.

The arms do different work, three runs show the spread and not a distribution, and only Android was measured. The benchmark page lists these limits and every run.

## When raw mobile-mcp is the better fit

Use mobile-mcp directly if most of these are true:

- You want to explore an app, debug a screen or answer a one-off question, and you do not plan to run the flow again.
- You want the agent to have the device's primitives, such as taps at coordinates, with no schema in between.
- One pass, as fast and cheap as possible, is what you need.

If you want a deterministic test but would rather stay with upstream's own tools, mobile-mcp's README points agents to [Mobilewright](https://mobilewright.dev/): it suggests telling the agent to write the flow as a Mobilewright test. Mobilewright was not part of the benchmark, and this page makes no claim about it.

## Related pages

- [Benchmark](../case-studies/benchmark.md) for the method, every run and the limits.
- [Greenlight vs Maestro](maestro.md), including Maestro's own MCP server.
- [GitHub Actions recipe](../ci/github-actions.md) for agent-free replay in CI.
- [The `glight mcp` prompts server](../mobile-mcp.md), which is not the device engine.
- [MCP tool reference](../reference/mcp-tools.md) for the engine's tools.
