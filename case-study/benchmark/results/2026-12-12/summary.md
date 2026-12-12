# Benchmark summary (claude-sonnet-5-5)

| Arm | Flow | Passed | Median cost (range) | Median tokens | Median agent time | Median turns |
|---|---|---|---|---|---|---|
| glight | notesnook | 3/3 | $0.17 ($0.17–$0.22) | 482071 | 137 s | 26 |
| glight | watchlist | 3/3 | $0.14 ($0.14–$0.14) | 296027 | 96 s | 16 |
| raw | watchlist | 3/3 | $0.09 ($0.08–$0.12) | 280260 | 33 s | 27 |

Time to first test: median 1.6 min (1.4–1.8 min), from `npm i -g glight-cli` to the first green `glight run`.
