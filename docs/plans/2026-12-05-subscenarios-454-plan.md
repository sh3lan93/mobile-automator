# Subscenarios S10 (#454): nested subscenario steps in the JUnit and HTML reports — plan

Refs #443. Builds on S3 (#447): a call is one step record whose
`sub_steps_executed` holds its inner steps under their expanded ids
(`<call_id>.<inner_id>`), and inner assertions are root `assertion_results`
under expanded ids. Reports today render top-level steps only.

## How a call is told apart in the result (no new field)

An entry is a **call** when one of its `sub_steps_executed` entries has an id
that starts with `<entry.step_id>` + `SCOPE_SEPARATOR` (`src/scenario/references.js`).
An authored id cannot contain the separator, so an inline `sub_steps` parent
never matches, and every result written before subscenarios renders unchanged.
Inside a call, all of its entries, at any depth, are its inner steps (nested
calls, #450, are calls inside a call: the same test, recursively).

## Shape

- `src/result/report-context.js` (the one classification)
  - `isCallEntry(entry)` (the rule above) and `innerOf(entry)` (its entries as
    a recursive tree, each `{ entry, inner }`).
  - `classifyRun` gives each step `inner` (that tree, `[]` for a non-call) and
    `innerCases`: for a call whose own outcome is a failure or pending, the
    **deepest entry it stopped at** (the last entry of `sub_steps_executed`,
    followed down while it has entries — the walk always stops at the last
    entry, `src/run/tree.js`), as one case `{ step: <that entry>, call: <call
    id>, outcome }`. The outcome is the call's own (an inner entry records
    neither `needs_agent` nor a duration; the call's kind is what that entry
    did, `src/run/actions/call.js`). A call that passed, was skipped, or was
    skipped as `optional` despite a failing inner step adds no case, so an
    inner entry can never turn a green run red.
  - Counts: inner cases are counted with the others (`tests`, `failures`,
    `skipped`), and `counts.inner` says how many. With no call: identical.
  - `resultImages` also yields the screenshots of call subtrees (so the HTML
    group can embed them; `report-images.js` already reads that one list).
- `src/result/junit.js`: after each call's step testcase, its inner case:
  `<testcase name="step: <inner id>">` (the expanded id names the call chain),
  property `call=<call id>`, the call's `<failure>`/`<skipped>`, its screenshot
  attachment and error. Inner assertions are already testcases named
  `<call_id>.<inner_id>`: unchanged.
- `src/result/html.js`: a call step renders its inner tree as a `<details>`
  group (status + duration in the call row; each inner step with its status
  badge, error and screenshot), open when the call failed or is pending. No
  script (CSP unchanged). Non-call steps: identical bytes.
- `src/run/summary.js`: unchanged (the envelope counts step records, frozen).
  `tests/unit/run/summary-report-agreement.test.js` gains a call fixture:
  per-step verdicts still agree, and report totals = envelope totals +
  `counts.inner`.
- `mauto suite`: renders per result through the same renderers; one test with
  a call result among two.
- Docs: report section of the reference docs + changelog entry; JUnit/HTML
  header comments; `report-coverage` NOT_RENDERED reason for
  `sub_steps_executed` updated (inline sub-steps still not rendered).
- Version: next free `1.2.0-rc.N` at sync.

## Tests (TDD, via subagents)

- report-context: call detection (inline parent with plain ids is not a call;
  nested call); inner case for failed / error / pending call; none for passed,
  skipped, optional-skipped call; counts with and without calls.
- junit: inner case name, property, child, attachment; counts attribute equal
  to the testcase elements; fixtures without calls render byte-for-byte (existing
  fixture snapshots + a new committed byte snapshot of `rich.json`).
- html: group present for a call, open on failure, inner screenshots embedded;
  non-call bytes unchanged; escaping of inner ids.
- summary agreement and suite as above.
- Each new guard mutated and seen red (detection rule, inner-case count,
  byte snapshot).
