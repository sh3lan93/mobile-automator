## Notesnook case study: replay results

### Engine: legacy

5 runs, 11 scenarios, overall pass rate 36.4%, 0 flaky, 0 missing. Suite wall-clock: median 336 s (min 327, max 350).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 0 | 0% | no | 0 | failed 5 | 36.69 | 38.377 |
| edit_note_title | 5 | 0 | 0% | no | 0 | failed 5 | 30.056 | 31.416 |
| first_run_offline_home | 5 | 5 | 100% | no | 0 | passed 5 | 12.653 | 18.842 |
| notebook_create_delete | 5 | 5 | 100% | no | 0 | passed 5 | 48.276 | 53.147 |
| pin_note | 5 | 0 | 0% | no | 0 | failed 5 | 25.421 | 26.073 |
| search_finds_note | 5 | 0 | 0% | no | 0 | failed 5 | 26.973 | 30.605 |
| search_no_results | 5 | 5 | 100% | no | 0 | passed 5 | 21.084 | 21.674 |
| settings_font_size | 5 | 5 | 100% | no | 0 | passed 5 | 42.442 | 42.74 |
| sort_by_title | 5 | 0 | 0% | no | 0 | failed 5 | 25.643 | 28.536 |
| tag_note | 5 | 0 | 0% | no | 0 | failed 5 | 26.157 | 26.619 |
| trash_and_restore | 5 | 0 | 0% | no | 0 | failed 5 | 26.004 | 26.41 |

### Engine: mobilecli

5 runs, 11 scenarios, overall pass rate 100%, 0 flaky, 0 missing. Suite wall-clock: median 248 s (min 216, max 271).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 5 | 100% | no | 0 | passed 5 | 23.285 | 25.855 |
| edit_note_title | 5 | 5 | 100% | no | 0 | passed 5 | 25.23 | 29.915 |
| first_run_offline_home | 5 | 5 | 100% | no | 0 | passed 5 | 5.535 | 6.461 |
| notebook_create_delete | 5 | 5 | 100% | no | 0 | passed 5 | 15.405 | 17.885 |
| pin_note | 5 | 5 | 100% | no | 0 | passed 5 | 23.852 | 25.988 |
| search_finds_note | 5 | 5 | 100% | no | 0 | passed 5 | 24.388 | 26.871 |
| search_no_results | 5 | 5 | 100% | no | 0 | passed 5 | 8.079 | 9.458 |
| settings_font_size | 5 | 5 | 100% | no | 0 | passed 5 | 12.856 | 15.202 |
| sort_by_title | 5 | 5 | 100% | no | 0 | passed 5 | 25.267 | 25.538 |
| tag_note | 5 | 5 | 100% | no | 0 | passed 5 | 41.16 | 46.435 |
| trash_and_restore | 5 | 5 | 100% | no | 0 | passed 5 | 34.701 | 38.338 |
