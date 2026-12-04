## Notesnook case study: replay results

### Engine: legacy

5 runs, 11 scenarios, overall pass rate 21.8%, 4 flaky, 0 missing. Suite wall-clock: median 310 s (min 303, max 393).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 0 | 0% | no | 0 | failed 5 | 35.228 | 36.907 |
| edit_note_title | 5 | 0 | 0% | no | 0 | failed 5 | 26.025 | 35.469 |
| first_run_offline_home | 5 | 3 | 60% | yes | 0 | failed 2, passed 3 | 12.496 | 35.571 |
| notebook_create_delete | 5 | 3 | 60% | yes | 0 | failed 2, passed 3 | 45.737 | 51.7 |
| pin_note | 5 | 0 | 0% | no | 0 | failed 5 | 22.02 | 35.554 |
| search_finds_note | 5 | 0 | 0% | no | 0 | failed 5 | 22.548 | 35.274 |
| search_no_results | 5 | 3 | 60% | yes | 0 | failed 2, passed 3 | 19.288 | 35.403 |
| settings_font_size | 5 | 3 | 60% | yes | 0 | failed 2, passed 3 | 39.234 | 45.168 |
| sort_by_title | 5 | 0 | 0% | no | 0 | failed 5 | 21.841 | 35.617 |
| tag_note | 5 | 0 | 0% | no | 0 | failed 5 | 22.587 | 35.32 |
| trash_and_restore | 5 | 0 | 0% | no | 0 | failed 5 | 22.86 | 35.646 |

### Engine: mobilecli

5 runs, 11 scenarios, overall pass rate 14.5%, 4 flaky, 0 missing. Suite wall-clock: median 356 s (min 98, max 359).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 0 | 0% | no | 0 | failed 5 | 32.753 | 34.398 |
| edit_note_title | 5 | 0 | 0% | no | 0 | failed 5 | 31.629 | 31.94 |
| first_run_offline_home | 5 | 2 | 40% | yes | 0 | failed 3, passed 2 | 32.014 | 32.492 |
| notebook_create_delete | 5 | 2 | 40% | yes | 0 | failed 3, passed 2 | 32.032 | 32.179 |
| pin_note | 5 | 0 | 0% | no | 0 | failed 5 | 31.904 | 32.424 |
| search_finds_note | 5 | 0 | 0% | no | 0 | failed 5 | 31.791 | 32.624 |
| search_no_results | 5 | 2 | 40% | yes | 0 | failed 3, passed 2 | 32.102 | 32.707 |
| settings_font_size | 5 | 2 | 40% | yes | 0 | failed 3, passed 2 | 32.078 | 32.286 |
| sort_by_title | 5 | 0 | 0% | no | 0 | failed 5 | 31.953 | 32.296 |
| tag_note | 5 | 0 | 0% | no | 0 | failed 5 | 32.095 | 32.405 |
| trash_and_restore | 5 | 0 | 0% | no | 0 | failed 5 | 31.823 | 32.07 |
