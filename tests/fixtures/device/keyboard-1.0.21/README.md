# iOS keyboard fixtures (mobile-mcp 1.0.21)

Real captures from the pinned engine, mobile-mcp 1.0.21 bundling mobilecli 1.0.25, taken 2026-12-04 on an iPhone 17 Pro simulator (iOS 26.5). Each file is the raw text `mobile_list_elements_on_screen` answered.

- `ios-sim.flutter-keyboard-up.txt`: Sample Shop (Flutter), More tab, search field focused with "zzz" typed and the keyboard up. The list has no keyboard keys and no focus flag.
- `ios-sim.flutter-keyboard-gone.txt`: the same screen after `press ENTER` closed the keyboard.
- `ios-sim.uikit-keyboard-up.txt`: Settings (native), search field focused with "zz" typed and the keyboard up. The keyboard is listed as elements of type `Key`, and the app has its own button labelled "Search".
- `ios-sim.uikit-keyboard-gone.txt`: the same screen after `press ENTER` closed the keyboard. No `Key` element is left.

Used by `tests/unit/device/semantic-press/resolver.test.js` (#439).
