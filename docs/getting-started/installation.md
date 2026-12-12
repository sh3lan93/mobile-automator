---
description: "Install the host-agnostic glight CLI from npm, wire it into your project and agent, and verify your device is visible."
---

# Installation

`glight` is a host-agnostic CLI. You install it once from npm, then wire it into each mobile project with `glight init` and `glight setup`.

## Prerequisites

Before installing Greenlight, ensure you have:

- **Host OS** — macOS or Linux. On Windows, use WSL2 (see below)
- **Node.js** v22.12 or higher (required for mobile-mcp automation engine)
- **An AI coding agent** — Claude Code, Cursor, Gemini CLI, GitHub Copilot, OpenAI Agents, or any MCP-capable agent
- A **mobile project** (Android, iOS, Flutter, React Native, KMP, or CMP)
- A **connected device or simulator** for running tests

### Windows hosts (WSL2)

`glight` runs on macOS and Linux only. Its device session is built on POSIX primitives (a Unix domain socket, `ps`, process-group signals), so on native Windows npm refuses the install with `EBADPLATFORM`. Install and run `glight` inside a WSL2 Linux distribution instead.

The device or emulator must be reachable from inside WSL — for example, pass a USB device through with [`usbipd-win`](https://github.com/dorssel/usbipd-win), or `adb connect` to an emulator running on the Windows side. WSL2 is the expected route, but it is not exercised in CI. See [Troubleshooting](https://github.com/sh3lan93/glight/blob/main/TROUBLESHOOTING.md#-glight-refuses-to-run-on-windows).

### Platform-Specific Requirements

#### Android
- Android SDK installed (API 21 / Android 5.0 or higher)
- ADB (Android Debug Bridge) available in your PATH
- Android Emulator running OR physical device connected via USB
- Device must be in developer mode with USB debugging enabled

#### iOS
- Xcode and Command Line Tools installed
- iOS 12.0 or higher
- iPhone simulator or physical device connected
- Sufficient disk space for simulator images (~10GB)

## Installation Steps

### 1. Install `glight`

```bash
npm i -g glight-cli      # exposes `glight` globally
```

This puts the `glight` command on your PATH (plus `glight-cli`, the same CLI under the package's name, which is what `npx` runs) and pulls in the pinned mobile-mcp automation engine, which is resolved from `node_modules` — nothing is fetched at runtime.

To run a verb without installing anything globally, use `npx glight-cli <verb>`.

Upgrading from `mobile-automator` 1.x? The package, the command and the workspace folder were renamed in 2.0. Follow [Upgrade to 2.0](../guides/upgrade-to-2.md): install `glight-cli`, run `glight migrate` in each project, and rename your `MAUTO_*` environment variables.

#### From source instead

Only needed if you want unreleased changes or intend to contribute:

```bash
git clone https://github.com/sh3lan93/glight
cd glight
npm install && npm link        # exposes `glight` globally
```

### 2. Verify the CLI Is Available

```bash
glight --help
```

You should see the list of `glight` verbs.

### 3. Wire It Into Your Project and Agent

From the root of any mobile project:

```bash
cd /path/to/your/mobile-app
glight init --agent claude      # or: cursor | gemini | copilot | agents | all
glight setup                    # add --mode agnostic for cross-platform apps
```

- `init` installs native Agent Skills into the host's skills directory (`.claude/skills/`, `.cursor/skills/`, `.gemini/skills/`, `.github/skills/`, `.agents/skills/`) and, for Claude Code and Cursor, also writes slash-commands/rules and the `glight` MCP entry (`.mcp.json`).
- `setup` scaffolds the `.glight/` workspace and writes `.glight/config.json`. Add `--mode agnostic` for cross-platform apps (Flutter/RN/KMP/CMP).

### 4. Verify Your Device Is Visible

```bash
glight devices                  # lists devices; glight devices use <id> to pin one
```

If a device or running emulator/simulator appears here, `glight` can drive it. If more than one is listed, pin the one you want with `glight devices use <id>` (and `glight devices clear` to unpin).

## Supported Platforms

| Platform | Detection | Build System | Device Control |
|----------|-----------|--------------|----------------|
| **Android** | ✅ Native, Gradle | Gradle | ✅ Emulator + Real Device |
| **iOS** | ✅ Native, Xcode | Xcode | ✅ Simulator + Real Device |
| **Flutter** | ✅ Cross-platform | Flutter CLI | ✅ All platforms |
| **React Native** | ✅ Metro bundler | React Native CLI | ✅ All platforms |
| **Kotlin Multiplatform** | ✅ KMP structure | Gradle | ✅ Android + iOS |
| **Compose Multiplatform** | ✅ CMP structure | Gradle + Xcode | ✅ Android + iOS |

## Using Another Agent

`glight init` ships native Agent Skills for Claude Code, Cursor, Gemini CLI, GitHub Copilot (`copilot`), and OpenAI Agents (`agents`). Any other AI agent can drive `glight` without an adapter:

- **MCP (recommended):** point your MCP-capable agent at the prompts server — `glight mcp` (stdio) — which exposes the `generate` / `execute` / `setup` workflows as prompts. Register it like any MCP server: command `glight`, args `["mcp"]`.
- **Plain shell:** have the agent read `glight bootstrap` once (the verb map + invariants), then read `glight guide <topic>` for a workflow and call the verbs (`glight elements`, `tap`, `type`, `assert`, …) directly. Every verb returns the `{ok, data, error, hint, schema_version}` envelope.

## Troubleshooting Installation

### "glight: command not found"

The install didn't expose the command, or your shell hasn't picked up the new PATH entry.

**Solution:**
1. Re-run `npm i -g glight-cli` (or, for a source checkout, `npm link` from inside the cloned repository)
2. Check that npm's global bin directory — `$(npm prefix -g)/bin` — is on your PATH
3. Verify installation: `which glight`
4. Restart your terminal and try again

### "npm install" fails

The pinned mobile-mcp dependency couldn't be installed.

**Solutions:**
- Check your internet connection and access to the npm registry
- Ensure Node.js is v22.12 or higher: `node --version`
- Clear the npm cache and retry: `npm cache clean --force && npm install`

### Platform Detection Fails

Setup can't detect your mobile project platform.

**Solutions:**
1. Ensure you're in the **root directory** of your mobile project
2. Supported detection patterns:
   - **Android**: `build.gradle`, `AndroidManifest.xml`, `src/main/`
   - **iOS**: `.xcodeproj/`, `Podfile`, `Info.plist`
   - **Flutter**: `pubspec.yaml`
   - **React Native**: `react-native.config.js`, `package.json` with React Native dependency
3. If detection still fails, setup will prompt you to select manually

### "ADB not found" (Android)

Android Debug Bridge (ADB) is not installed.

**Solutions:**
- Install Android SDK and add it to your PATH
- Or manually add ADB: `export PATH=$PATH:~/Library/Android/sdk/platform-tools`
- Verify: `adb devices`

### Device Not Detected

`glight devices` shows nothing.

**Android:**
1. Check USB cable connection
2. Enable Developer Mode on device
3. Enable USB Debugging
4. Authorize the computer on your device
5. Run: `adb devices`

**iOS:**
1. Trust the computer on your device
2. Check Xcode can see the device: `xcrun simctl list`
3. For simulators, ensure Xcode is updated

## Next Steps

Once installation is verified:

1. **[Quick Start](quick-start.md)** — Run your first test (measured: a median of 1.6 minutes from install to the first passing `glight run`, see the [benchmark](../case-studies/benchmark.md))
2. **[Setup Guide](../guides/setup.md)** — Understand the setup workflow
3. **[Architecture](../concepts/architecture.md)** — Learn how Greenlight works

---

**Need more help?** See the [Troubleshooting Guide](../faq.md) for additional solutions.
