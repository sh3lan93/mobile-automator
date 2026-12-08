# Recorded dispatches

One directory per dispatch of
[`case-study-notesnook.yml`](../../../.github/workflows/case-study-notesnook.yml),
named by its Actions run id. Each holds the `aggregate` job's
`summary.json` and `summary.md` as downloaded from the run's
`case-study-results` artifact, unedited. The per-run logs, JUnit files and
failure screenshots stay in the run's other artifacts (GitHub keeps them for
90 days).

| Run | Ref and commit | Date (UTC) | Status | What it shows |
|---|---|---|---|---|
| [48091161165](https://github.com/sh3lan93/glight/actions/runs/48091161165) | `chore/notesnook-on-glight` at `00e254dd` | 2026-12-08 15:14–15:23 | **The published numbers** (measured on release 2.0.1 of `glight-cli`) | All 10 runs complete. mobilecli 55/55; legacy 20/55, the same 35 `clear_text` failures at the same steps as on 0.43.6; suite medians 248 s (mobilecli) and 336 s (legacy) |
| [47258814705](https://github.com/sh3lan93/glight/actions/runs/47258814705) | `main` at `c55f0e13` | 2026-12-04 03:23–03:31 | Reproduction of 0.43.6 from `main` | All 10 runs complete. Same outcome for every scenario in every run as 47255638700; suite medians 217 s (mobilecli) and 332 s (legacy) against 203 s and 325 s |
| [47255638700](https://github.com/sh3lan93/glight/actions/runs/47255638700) | `docs/374-case-study-results` at `15bc0bb5` | 2026-12-04 02:58–03:06 | The 0.43.6 numbers, kept as the comparison | All 10 runs complete. mobilecli 55/55; legacy 20/55, every failure `clear_text` (#378); suite medians 203 s (mobilecli) and 325 s (legacy) |
| [47254423282](https://github.com/sh3lan93/glight/actions/runs/47254423282) | `docs/374-case-study-results` at `15bc0bb5` | 2026-12-04 02:48–02:56 | Incomplete | Same results as 47255638700, but `mobilecli` run 3 was cancelled mid-replay from outside the workflow; the aggregator lists it as a harness error |
| [47252065802](https://github.com/sh3lan93/glight/actions/runs/47252065802) | `main` at `48eac9e8` | 2026-12-04 02:30–02:39 | Harness faults | The first dispatch. 5 of 10 runs lost every scenario to a boot-time "isn't responding" dialog, and on mobilecli 7 scenarios tapped the generated note title before the app had set it. Both were fixed before the next dispatch (authoring log, shared correction 9; `ci/settle-emulator.sh`). Its `flaky` flags come from whole runs failing, not from scenarios |

Each dispatch installed the release pinned in the workflow at the time, and
every scenario's result records it in `executor`: 0.43.6, from before the 2.0
rename, for the four dispatches of 2026-12-04. Dispatch 48091161165 was
measured on release 2.0.1 of `glight-cli` (the workflow's `GLIGHT_VERSION`).
