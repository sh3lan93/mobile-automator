# mobile-mcp 1.0.21 fixtures

Real captures from the pinned engine, mobile-mcp 1.0.21 bundling mobilecli 1.0.25.

- `crashes-device-not-found.txt`: captured 2026-12-04 from mobilecli 1.0.25 (mobile-mcp 1.0.21) by asking the pinned binary for the crash list of a serial it does not know (`device crashes list --device <serial>`). Only the serial was changed, to `emulator-5554`. This is the error message mobile-mcp passes on: stderr only, since mobilecli's JSON goes to stdout. Used by `tests/unit/device/bridge.test.js` (#423).
