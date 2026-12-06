#!/usr/bin/env bash
set -euo pipefail

# Packed-tarball smoke check.
#
# Verifies the npm tarball actually ships a working CLI: builds it with
# `npm pack`, installs the tarball into a fresh temp prefix, then asserts the
# installed `glight` bin behaves (version, schema, guide). Wired into both the
# CI test job and the publish job so a broken tarball can never be published.
#
# Usage: scripts/pack-smoke.sh   (run from the repo root)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# 1-2. Build the tarball and install it into a fresh prefix (no dev deps, no
#      global install) through the repo's one pack-and-install.
GLIGHT="$("$REPO_ROOT/scripts/install-packed-glight.sh" "$TMP_DIR")"

# 3. The `glight` bin exists (the script checks) and `--version` exits 0.
"$GLIGHT" --version >/dev/null

# 3b. The command named after the package, which is what lets `npx glight-cli
#     <verb>` pick a command, is installed beside it and is the same CLI.
GLIGHT_CLI="$(dirname "$GLIGHT")/glight-cli"
if [ ! -x "$GLIGHT_CLI" ]; then
  echo "FAIL: glight-cli bin missing at $GLIGHT_CLI" >&2
  exit 1
fi
if [ "$("$GLIGHT_CLI" --version)" != "$("$GLIGHT" --version)" ]; then
  echo "FAIL: 'glight-cli --version' does not match 'glight --version'" >&2
  exit 1
fi

# 4. `glight schema scenario` prints parseable JSON containing "$schema_version".
SCHEMA="$("$GLIGHT" schema scenario)"
if ! printf '%s' "$SCHEMA" | node -e "JSON.parse(require('fs').readFileSync(0, 'utf8'))" >/dev/null 2>&1; then
  echo "FAIL: 'glight schema scenario' did not print valid JSON" >&2
  exit 1
fi
if ! printf '%s' "$SCHEMA" | grep -q '"$schema_version"'; then
  echo "FAIL: 'glight schema scenario' missing \$schema_version" >&2
  exit 1
fi

# 5. `glight guide generate` output contains no surviving '{{' placeholder.
GUIDE="$("$GLIGHT" guide generate)"
if printf '%s' "$GUIDE" | grep -q '{{'; then
  echo "FAIL: 'glight guide generate' leaked a {{ placeholder }}" >&2
  exit 1
fi

# One failure report for every verb check below: the verb, what went wrong,
# then its exit status, stdout and stderr, and exit 1.
# Usage: verb_fail <verb> <status> <stdout> <stderr-file> <message>
verb_fail() {
  echo "FAIL: 'glight $1' $5" >&2
  echo "  exit: $2" >&2
  echo "  stdout: $3" >&2
  echo "  stderr:" >&2
  sed 's/^/    /' "$4" >&2
  exit 1
}

# 6. `glight devices` starts the real engine and answers ok:true with a list.
#
#    Every check above runs without mobile-mcp; this is the only step that
#    starts the pinned engine from the PACKED tarball. It proves two things
#    nothing else does: the MCP handshake between our client SDK (1.x) and the
#    engine's server SDK (2.0) completes, and the per-platform `mobilecli`
#    binary resolved on this OS. The --ignore-scripts install above is fine for
#    that: mobilecli ships its binaries as per-platform optionalDependencies,
#    not a postinstall download (#199).
#
#    No device is attached in CI (and adb may be absent), so the expected
#    answer is an empty list — the point is ok:true, not what is listed. It runs
#    from a fresh empty directory so no workspace is discovered, and that
#    directory must still be empty afterwards: `devices` needs no workspace and
#    must not create one (#188). Telemetry is disabled for this one call.
DEVICES_DIR="$TMP_DIR/devices-cwd"
mkdir "$DEVICES_DIR"
DEVICES_STDERR="$TMP_DIR/devices.stderr"
DEVICES_STATUS=0
DEVICES_OUT="$(cd "$DEVICES_DIR" && MOBILEMCP_DISABLE_TELEMETRY=1 "$GLIGHT" devices 2>"$DEVICES_STDERR")" || DEVICES_STATUS=$?
if [ "$DEVICES_STATUS" -ne 0 ]; then
  verb_fail devices "$DEVICES_STATUS" "$DEVICES_OUT" "$DEVICES_STDERR" "exited non-zero"
fi
if ! printf '%s' "$DEVICES_OUT" | node -e "
  const env = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  process.exit(env.ok === true && Array.isArray(env.data) ? 0 : 1);
" >/dev/null 2>&1; then
  verb_fail devices "$DEVICES_STATUS" "$DEVICES_OUT" "$DEVICES_STDERR" "did not print an ok:true envelope with a device array"
fi
if [ -n "$(ls -A "$DEVICES_DIR")" ]; then
  verb_fail devices "$DEVICES_STATUS" "$DEVICES_OUT" "$DEVICES_STDERR" "wrote into its working directory: $(ls -A "$DEVICES_DIR" | tr '\n' ' ')"
fi

# 7. The `glight run` verb ships in the tarball (replay R6, #282).
#
#    Nothing above reaches `run`. In a fresh workspace (`setup` is
#    non-interactive), a scenario that fails schema validation must be refused
#    with invalid_input, exit 3. That answer is only possible if the verb is
#    registered and its pre-device checks run from the packed files — and it
#    needs no device: prepareRun refuses before connecting. (An unregistered
#    verb would be a commander parse failure, not invalid_input from the
#    scenario.) Telemetry is disabled for both calls.
RUN_DIR="$TMP_DIR/run-cwd"
mkdir "$RUN_DIR"
RUN_STDERR="$TMP_DIR/run.stderr"
RUN_STATUS=0
RUN_OUT=""
RUN_OUT="$(cd "$RUN_DIR" && GLIGHT_TELEMETRY=0 MOBILEMCP_DISABLE_TELEMETRY=1 "$GLIGHT" setup 2>"$RUN_STDERR")" || RUN_STATUS=$?
if [ "$RUN_STATUS" -ne 0 ]; then
  verb_fail run "$RUN_STATUS" "$RUN_OUT" "$RUN_STDERR" "could not run: 'glight setup' exited non-zero"
fi
printf '%s\n' '{"$schema_version": "2.1", "scenario_id": "pack_smoke"}' >"$RUN_DIR/invalid.json"
RUN_OUT="$(cd "$RUN_DIR" && GLIGHT_TELEMETRY=0 MOBILEMCP_DISABLE_TELEMETRY=1 "$GLIGHT" run invalid.json 2>"$RUN_STDERR")" || RUN_STATUS=$?
if [ "$RUN_STATUS" -ne 3 ]; then
  verb_fail run "$RUN_STATUS" "$RUN_OUT" "$RUN_STDERR" "on a schema-invalid scenario did not exit 3"
fi
if ! printf '%s' "$RUN_OUT" | node -e "
  const env = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  process.exit(env.ok === false && env.error && env.error.kind === 'invalid_input' ? 0 : 1);
" >/dev/null 2>&1; then
  verb_fail run "$RUN_STATUS" "$RUN_OUT" "$RUN_STDERR" "did not print an ok:false invalid_input envelope"
fi

# 8. Subscenarios ship in the tarball (#455).
#
#    In the workspace step 7 set up, one subscenario (`subscenarios/login.json`,
#    with an input and an output) and one schema-2.2 scenario that calls it with
#    run_scenario. `subscenario list` must list it valid, and `validate --strict
#    --expanded` must answer ok with the call expanded into its inner steps,
#    ids prefixed by the call's. Both read the packed subscenario schema, store
#    and loader; neither needs a device. Telemetry is disabled for both calls.
SUB_STDERR="$TMP_DIR/subscenario.stderr"
SUB_STATUS=0
SUB_OUT=""
SUB_VERB=""
mkdir -p "$RUN_DIR/.glight/subscenarios"
cat >"$RUN_DIR/.glight/subscenarios/login.json" <<'JSON'
{
  "$schema_version": "2.2",
  "subscenario_id": "login",
  "inputs": { "email": { "type": "string" } },
  "outputs": { "display_name": { "type": "string" } },
  "steps": [
    { "id": "type_email", "action": "type", "target": "Email field", "value": "${email}", "description": "Type the email" },
    { "id": "read_name", "action": "capture_value", "target": "Name", "capture_to": "display_name", "description": "Read the name" }
  ]
}
JSON
cat >"$RUN_DIR/calls_login.json" <<'JSON'
{
  "$schema_version": "2.2",
  "scenario_id": "calls_login",
  "name": "Calls login",
  "description": "A scenario that calls the login subscenario.",
  "platform": "android",
  "app_package": "com.example.app",
  "metadata": { "app_version": "1.0.0", "environment": "staging" },
  "variables": { "user_name": { "type": "string", "description": "The signed-in name" } },
  "steps": [
    { "id": "launch", "action": "launch_app", "description": "Launch the app" },
    { "id": "sign_in", "action": "run_scenario", "subscenario": "login", "with": { "email": "qa@example.com" }, "outputs": { "display_name": "user_name" }, "description": "Sign in" }
  ],
  "assertions": []
}
JSON
SUB_VERB="subscenario list"
SUB_OUT="$(cd "$RUN_DIR" && GLIGHT_TELEMETRY=0 MOBILEMCP_DISABLE_TELEMETRY=1 "$GLIGHT" subscenario list 2>"$SUB_STDERR")" || SUB_STATUS=$?
if [ "$SUB_STATUS" -ne 0 ]; then
  verb_fail "$SUB_VERB" "$SUB_STATUS" "$SUB_OUT" "$SUB_STDERR" "exited non-zero"
fi
if ! printf '%s' "$SUB_OUT" | node -e "
  const env = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  const subs = env.ok === true && env.data && env.data.subscenarios;
  const ok = Array.isArray(subs) && subs.length === 1 && subs[0].id === 'login' && subs[0].valid === true
    && subs[0].inputs.email && subs[0].inputs.email.type === 'string'
    && subs[0].outputs.display_name && subs[0].outputs.display_name.type === 'string';
  process.exit(ok ? 0 : 1);
" >/dev/null 2>&1; then
  verb_fail "$SUB_VERB" "$SUB_STATUS" "$SUB_OUT" "$SUB_STDERR" "did not list the login subscenario as valid with its input and output"
fi
SUB_VERB="validate --strict --expanded"
SUB_OUT="$(cd "$RUN_DIR" && GLIGHT_TELEMETRY=0 MOBILEMCP_DISABLE_TELEMETRY=1 "$GLIGHT" validate calls_login.json --strict --expanded 2>"$SUB_STDERR")" || SUB_STATUS=$?
if [ "$SUB_STATUS" -ne 0 ]; then
  verb_fail "$SUB_VERB" "$SUB_STATUS" "$SUB_OUT" "$SUB_STDERR" "exited non-zero"
fi
if ! printf '%s' "$SUB_OUT" | node -e "
  const env = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  const steps = env.ok === true && env.data && env.data.valid === true && env.data.scenario && env.data.scenario.steps;
  const call = Array.isArray(steps) && steps.find((s) => s.id === 'sign_in');
  const inner = call && Array.isArray(call.sub_steps) ? call.sub_steps.map((s) => s.id).join(',') : '';
  process.exit(inner === 'sign_in.type_email,sign_in.read_name' ? 0 : 1);
" >/dev/null 2>&1; then
  verb_fail "$SUB_VERB" "$SUB_STATUS" "$SUB_OUT" "$SUB_STDERR" "did not answer ok with the call expanded into sign_in.type_email, sign_in.read_name"
fi

echo "pack-smoke OK: packed glight $("$GLIGHT" --version) installed and CLI verified"
