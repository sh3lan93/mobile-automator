---
title: "Appium alternative: Greenlight and the element-first approach"
description: "Compare Greenlight and Appium: keep the accessibility tree, drop the WebDriver server, driver matrix, and capability wrangling. Includes a migration path."
---

# Appium alternative: Greenlight and the element-first approach

Appium is a WebDriver-based automation server. A client library opens a session, passes capabilities that select a driver and a device, and sends WebDriver commands to find and interact with elements.

`glight` starts from a different premise. There is no WebDriver client and no capability negotiation. A JSON scenario names targets by visible text and semantic role, and the `glight` CLI resolves each target against the live element list at replay time. The accessibility tree is still the source of truth. The server, the driver matrix, and the session setup are not part of your test code.

## What Appium gives you

Appium's strengths are real and worth naming before the comparison:

- A standardized WebDriver protocol with clients in many languages.
- Drivers that cover Android and iOS, plus a broader driver ecosystem than `glight` has.
- Fine-grained control over sessions, capabilities, and element lookup.
- A large ecosystem of grids, cloud vendors, reporters, and integrations.

If those are the properties your team depends on, Appium is a reasonable default and this page will not talk you out of it.

## What you keep

The core idea transfers: inspect the UI tree, find an element, act on it, assert on the result.

- **The element list.** `glight elements` returns the on-screen elements with text, label, type, bounds, and center. It is the same kind of information an Appium accessibility lookup gives you, in a smaller, platform-agnostic shape.
- **Visible text and accessibility labels.** Those are the most durable selectors in both tools. They survive refactors that break resource IDs and XPath.
- **Real devices and emulators.** `glight` drives both through the same verbs. iOS simulators are the verified iOS target in this repository; real iOS devices are not verified, which is covered below.

## What you drop

- **The WebDriver server.** There is no Appium server to start, no `/wd/hub` endpoint, no session URL. `glight` talks to a bundled device engine through a persistent local session daemon.
- **The driver matrix.** You do not choose UiAutomator2 or XCUITest in a capability. `glight` selects the platform mechanics; the workspace has one `engine` setting (`mobilecli` by default, `legacy` as an alternative), and that is a device-reading choice, not a per-test driver.
- **Capability wrangling.** No `platformName`, `automationName`, `deviceName`, `app`, or vendor-specific capability object in the test. The app package and environment live in scenario metadata and workspace config.
- **Per-platform test code.** In platform-agnostic mode, one scenario runs on Android and iOS. OS-shaped actions such as back, keyboard dismissal, and permission handling resolve at replay time.
- **Resource IDs and XPath as the primary selector.** `glight` targets a semantic description and resolves it to the first matching element whose bounds intersect the screen. That is intentionally less expressive than XPath. It is also what makes the scenario portable.

## The same test in both models

An Appium session starts with capabilities like these. The exact driver and vendor options depend on your setup:

```json
{
  "platformName": "Android",
  "appium:automationName": "UiAutomator2",
  "appium:deviceName": "emulator-5554",
  "appium:app": "/Users/you/projects/shop/app/build/outputs/apk/debug/app-debug.apk"
}
```

The `glight` equivalent puts the app identity in the scenario and the device choice on the command line or in the workspace selection:

```json
{
  "$schema_version": "2.1",
  "scenario_id": "login_happy_path",
  "name": "Login with valid credentials",
  "description": "Signs in with a test account and checks the home screen",
  "platform": "cross-platform",
  "app_package": "com.example.shop",
  "metadata": { "app_version": "2.4.1", "environment": "staging" },
  "steps": [
    { "id": "launch", "action": "launch_app", "description": "Launch the app" },
    {
      "id": "wait_login",
      "action": "wait_for_element",
      "description": "Wait for the login form",
      "target": "Email",
      "wait_config": { "type": "element_visible", "timeout_ms": 15000 }
    },
    { "id": "tap_email", "action": "tap", "description": "Focus the email field", "target": "Email" },
    { "id": "type_email", "action": "type", "description": "Enter the test email", "value": "test@example.com" },
    { "id": "tap_password", "action": "tap", "description": "Focus the password field", "target": "Password" },
    { "id": "type_password", "action": "type", "description": "Enter the test password", "value": "correct-horse-battery" },
    { "id": "tap_sign_in", "action": "tap", "description": "Submit the form", "target": "Sign in" },
    {
      "id": "wait_home",
      "action": "wait_for_element",
      "description": "Wait for the signed-in home screen",
      "target": "Welcome back",
      "wait_config": { "type": "element_visible", "timeout_ms": 20000 }
    }
  ],
  "assertions": [
    {
      "id": "welcome_shown",
      "after_step": "wait_home",
      "type": "text_contains",
      "description": "The home screen greets the signed-in user",
      "element_description": "Welcome back",
      "expected_substring": "Welcome"
    }
  ]
}
```

Run it with `glight run .glight/scenarios/login_happy_path.json`. The runner resolves "Email", "Password", and "Sign in" against the current screen, performs the steps, evaluates the two mechanical assertions, writes a result file, and exits `0`, `6`, or `7`.

## Expanded comparison

The FAQ has a short comparison table. This is the expanded version, focused on Appium.

| Aspect | Appium | Greenlight |
|---|---|---|
| Test definition | Code in a WebDriver client language, plus capabilities | JSON scenario, usually authored from natural language by an agent |
| Execution model | Client opens a session against the Appium server | `glight` verbs drive a bundled engine through a local session daemon |
| Selector strategy | Accessibility id, resource-id, XPath, class name, and other locators | Visible text and semantic role, resolved to the first on-screen match |
| Wait strategy | Explicit waits written in code | `wait_config` timeouts, `retry_policy`, conditions, and waits in the scenario |
| Control flow | Whatever the host language provides | Retries, conditions, sub-steps, and variables in the schema |
| Assertions | Whatever the test code and assertion library provide | 27 typed assertions: 18 mechanical, 1 pixel diff, 8 agent-judged |
| Cross-platform suite | Separate code paths, often separate suites | One scenario in platform-agnostic mode, with semantic actions |
| Debugging | Appium logs, inspector tools, screenshots | `glight elements`, `glight screenshot`, result JSON, JUnit, HTML |
| CI integration | Appium server plus a grid or cloud | `glight run` or `glight suite`, exit codes, JUnit and HTML |
| Ecosystem and maturity | Broader | Narrower; 1.x |

Appium gives you a protocol and leaves orchestration to your code. `glight` gives you a fixed scenario vocabulary and a runner that understands it. The first is more flexible; the second is easier for an agent to produce and replay consistently.

## Migration path

`glight` does not import Appium tests. There is no capability converter and no code generator. A migration is a re-authoring, and it should be incremental.

1. **Inventory the flows you actually run.** Start with smoke and revenue-critical paths, not the whole suite.
2. **Rewrite locators as user-visible descriptions.** Replace resource IDs and XPath with the text or accessibility label a person sees. If a control has no label, add one in the app or target it by coordinates.
3. **Write one scenario.** Use an agent with `/glight-generate`, or write the JSON by hand against the [schema](../reference/schema.md).
4. **Validate before replay.** `glight validate --strict <file>` fails on actions that cannot replay unattended and on broken step or variable references.
5. **Run and triage by exit code.** `0` passed, `6` test failed, `7` incomplete because an assertion needs an agent, `2` engine timeout. Do not treat `7` as a pass in CI.
6. **Move one flow into CI.** Run it next to the Appium job, compare stability over several builds, and retire Appium coverage only when the replacement has proven itself.

A practical mapping:

| Appium concept | Greenlight equivalent |
|---|---|
| Capabilities object | Workspace config plus the scenario's `app_package` and `metadata` |
| Session | One persistent `glight` device session, managed with `glight session` |
| Find element by accessibility id | `target` or `element_description` using visible text or label |
| Click / send keys | `tap` and `type` steps |
| Explicit wait | `wait_for_element` with `wait_config`, or `retry_policy` on a step |
| Test assertion in code | A typed assertion in the scenario's `assertions` array |
| Screenshot on failure | Automatic failure screenshot, plus optional `screenshot_match` baselines |

## What Greenlight does not replace

- **Language bindings.** If your tests are Java, Python, or JavaScript programs that share helpers with the rest of your test platform, `glight` is a separate CLI, not a library in that language.
- **The broader driver ecosystem.** Appium's driver model reaches beyond what `glight` covers, including grids and hosted devices.
- **Fine-grained session control.** Custom capabilities, direct WebDriver commands, and unusual app lifecycle operations have no direct `glight` verb.
- **Deep WebView inspection.** On the Notesnook case study, the React Native note editor is a WebView. Plain text is readable, but formatting has no observable state, so no scenario checks rich text.
- **Real iOS device confidence.** `glight` simulators are verified weekly by CI. Real iOS devices are not. If your matrix requires them today, that is a gap.

## When to stay on Appium

Stay if most of these are true:

- You have a large, working Appium suite and a team fluent in its client libraries.
- You depend on Appium's driver ecosystem, grid, or a cloud vendor.
- You need fine-grained WebDriver control or custom capabilities.
- You need a vendor contract or enterprise support.
- Your tests share code with a broader Java, Python, or JavaScript test platform.

## When Greenlight is a better fit

Consider `glight` if most of these are true:

- You want tests authored from natural language by an AI coding agent, with a schema that constrains the output.
- You want one scenario to run on Android and iOS, not one code path per platform.
- You want retries, conditions, waits, and variables inside the test format rather than in surrounding code.
- You want a deterministic replay path for CI with explicit exit codes.
- You want a small, uniform JSON contract instead of a WebDriver session and a driver matrix.

## Caveats

- `glight`'s CLI, envelope, schemas, and exit codes are frozen from 1.0 under the [stability promise](../reference/stability.md); the surrounding ecosystem is younger than Appium's.
- iOS simulators are verified weekly by CI, but those runs are not a required check. Real iOS devices are unverified. See [iOS support and verification](../reference/ios-verification.md).
- Agent-judged assertions end a run at exit `7` until an agent records a verdict. Keep CI scenarios mechanical or baseline-backed.
- A control with no text or accessibility label may need coordinates, which are less portable.

## Related pages

- [Maestro alternative](maestro.md) for a comparison with a YAML-first black-box tool.
- [React Native test automation](../react-native-test-automation.md) for a real-app case study.
- [CLI Verbs](../reference/cli-verbs.md) for the command contract.
- [Assertion types](../reference/assertions.md) for the mechanical and agent-judged split.
- [GitHub Actions recipe](../ci/github-actions.md) for a copy-paste CI job.
