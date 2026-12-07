# Security Policy

## Supported versions

Greenlight is published as the `glight-cli` npm package from 2.0. Security
fixes go to the **2.x** line: every published 2.x release, prereleases
included. Run `npm view glight-cli dist-tags` to see what is published right now.
The 1.x and 0.x lines, published as `mobile-automator`, are end-of-life and
receive no fixes; [upgrade to 2.0](https://sh3lan93.github.io/glight/guides/upgrade-to-2/)
before reporting.

## Reporting a vulnerability

**Do not open a public issue containing exploit details.**

GitHub private vulnerability reporting is currently **not enabled** on this
repository (checked 2026-12-05), so there is no private Security-tab form to
use yet. Report through this route instead:

1. Open a short issue at
   [github.com/sh3lan93/glight/issues](https://github.com/sh3lan93/glight/issues/new)
   saying only that you have a security report and asking the maintainers for a
   private channel. Do not include the vulnerability, proof-of-concept code,
   logs, screenshots or device/app data in that issue.
2. A maintainer will reply with a private channel; send the details there.
3. If GitHub private vulnerability reporting is enabled later, use
   **Security → Report a vulnerability** on the repository instead of step 1.

In the private report, include the affected `glight` version, your platform
(macOS or Linux), a minimal reproduction, and the impact you believe it has.
Redact device serials, app package names, screenshots and filesystem paths;
those are sensitive test artifacts.

## Expected response

We aim to acknowledge a private report within **5 business days** and provide an
initial assessment within **10 business days**. These are targets, not a
service-level guarantee. Please give us reasonable time to fix the issue before
any public disclosure, and coordinate the disclosure date with us.

## Scope

In scope: the `glight` CLI in this repository — scenario parsing, workspace and
path handling, telemetry, the device-session daemon, and the shipped `bin/`
entry points.

Out of scope: vulnerabilities in the app under test, in Android or iOS, or in
the upstream device engine `@mobilenext/mobile-mcp` (report those to its
maintainers); and issues that require an attacker who already controls the
developer's machine, emulator or shell environment.

## What Greenlight can access

`glight` drives real devices and emulators, not a sandbox. During a run it can
read device state — the UI element list, screen contents, screenshots and
device model/OS level — and it can tap and type into apps. Treat scenarios,
result files, screenshots and the `.glight/.logs/` directory as
sensitive artifacts, and redact them before sharing. Telemetry is off by
default and collects nothing unless explicitly enabled; see
[PRIVACY.md](PRIVACY.md).
