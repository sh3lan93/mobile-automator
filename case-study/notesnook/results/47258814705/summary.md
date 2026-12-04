## Notesnook case study: replay results

### Engine: legacy

5 runs, 11 scenarios, overall pass rate 36.4%, 0 flaky, 0 missing. Suite wall-clock: median 332 s (min 308, max 338).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 0 | 0% | no | 0 | failed 5 | 36.391 | 39.471 |
| edit_note_title | 5 | 0 | 0% | no | 0 | failed 5 | 23.721 | 31.383 |
| first_run_offline_home | 5 | 5 | 100% | no | 0 | passed 5 | 12.749 | 16.588 |
| notebook_create_delete | 5 | 5 | 100% | no | 0 | passed 5 | 46.103 | 52.553 |
| pin_note | 5 | 0 | 0% | no | 0 | failed 5 | 25.058 | 28.139 |
| search_finds_note | 5 | 0 | 0% | no | 0 | failed 5 | 25.402 | 26.331 |
| search_no_results | 5 | 5 | 100% | no | 0 | passed 5 | 20.149 | 21.2 |
| settings_font_size | 5 | 5 | 100% | no | 0 | passed 5 | 41.294 | 45.641 |
| sort_by_title | 5 | 0 | 0% | no | 0 | failed 5 | 28.099 | 30.342 |
| tag_note | 5 | 0 | 0% | no | 0 | failed 5 | 24.186 | 26.119 |
| trash_and_restore | 5 | 0 | 0% | no | 0 | failed 5 | 25.187 | 26.644 |

### Engine: mobilecli

5 runs, 11 scenarios, overall pass rate 100%, 0 flaky, 0 missing. Suite wall-clock: median 217 s (min 208, max 246).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 5 | 100% | no | 0 | passed 5 | 21.04 | 25.604 |
| edit_note_title | 5 | 5 | 100% | no | 0 | passed 5 | 23.129 | 26.519 |
| first_run_offline_home | 5 | 5 | 100% | no | 0 | passed 5 | 4.524 | 5.723 |
| notebook_create_delete | 5 | 5 | 100% | no | 0 | passed 5 | 14.661 | 15.785 |
| pin_note | 5 | 5 | 100% | no | 0 | passed 5 | 22.014 | 24.011 |
| search_finds_note | 5 | 5 | 100% | no | 0 | passed 5 | 21.807 | 23.294 |
| search_no_results | 5 | 5 | 100% | no | 0 | passed 5 | 7.164 | 8.288 |
| settings_font_size | 5 | 5 | 100% | no | 0 | passed 5 | 11.043 | 13.08 |
| sort_by_title | 5 | 5 | 100% | no | 0 | passed 5 | 20.575 | 23.206 |
| tag_note | 5 | 5 | 100% | no | 0 | passed 5 | 36.986 | 42.349 |
| trash_and_restore | 5 | 5 | 100% | no | 0 | passed 5 | 30.809 | 33.802 |
