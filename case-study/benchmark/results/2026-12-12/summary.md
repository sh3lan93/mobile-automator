# Benchmark summary (claude-sonnet-5-5)

| Arm | Flow | Passed | Median cost (range) | Median tokens | Median agent time | Median turns |
|---|---|---|---|---|---|---|
| glight | notesnook | 3/3 | $0.17 ($0.17–$0.22) | 482071 | 137 s | 26 |
| glight | watchlist | 3/3 | $0.14 ($0.14–$0.14) | 296027 | 96 s | 16 |
| maestro | watchlist | 3/3 | $0.11 ($0.10–$0.11) | 213919 | 92 s | 10 |
| raw | watchlist | 3/3 | $0.09 ($0.08–$0.12) | 280260 | 33 s | 27 |

Time to first test (glight/notesnook): median 2.4 min (2.3–2.5 min), from `npm i -g glight-cli` to the first green `glight run`.

Time to first test (glight/watchlist): median 1.6 min (1.4–1.8 min), from `npm i -g glight-cli` to the first green `glight run`.

Time to first test (maestro/watchlist): median 1.6 min (1.5–1.8 min), from the Maestro install to the first green flow run.

Replay (glight/watchlist): 3/3 passed, median 18 s (17–20 s), no model call.

Replay (maestro/watchlist): 3/3 passed, median 35 s (31–38 s), no model call.

Break-even (glight/watchlist): authoring $0.14 once, then $0 per replay, vs $0.09 per raw run: glight costs no more from run 2; time: glight takes no longer from run 6.

Break-even (maestro/watchlist): authoring $0.11 once, then $0 per replay, vs $0.09 per raw run: maestro costs no more from run 2; time: never, a replay is no faster than a raw run.

Repeat replays (glight/watchlist): 20/20 passed, 0 hangs, median 19 s (15–24 s), no model call; by saved test: rep 1 5/5, median 21 s (19–24 s); rep 2 10/10, median 18 s (16–21 s); rep 3 5/5, median 18 s (15–21 s).

Repeat replays (maestro/watchlist): 19/20 passed, 0 hangs, median 34 s (20–48 s), no model call; by saved test: rep 1 5/5, median 32 s (31–38 s); rep 2 10/10, median 37 s (34–48 s); rep 3 4/5, median 31 s (20–32 s).
