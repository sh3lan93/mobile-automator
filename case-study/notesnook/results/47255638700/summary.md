## Notesnook case study: replay results

### Engine: legacy

5 runs, 11 scenarios, overall pass rate 36.4%, 0 flaky, 0 missing. Suite wall-clock: median 325 s (min 317, max 341).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 0 | 0% | no | 0 | failed 5 | 35.717 | 39.958 |
| edit_note_title | 5 | 0 | 0% | no | 0 | failed 5 | 25.713 | 31.238 |
| first_run_offline_home | 5 | 5 | 100% | no | 0 | passed 5 | 12.65 | 13.461 |
| notebook_create_delete | 5 | 5 | 100% | no | 0 | passed 5 | 47.229 | 48.64 |
| pin_note | 5 | 0 | 0% | no | 0 | failed 5 | 25.029 | 25.831 |
| search_finds_note | 5 | 0 | 0% | no | 0 | failed 5 | 25.312 | 26.121 |
| search_no_results | 5 | 5 | 100% | no | 0 | passed 5 | 19.763 | 20.409 |
| settings_font_size | 5 | 5 | 100% | no | 0 | passed 5 | 41.426 | 44.444 |
| sort_by_title | 5 | 0 | 0% | no | 0 | failed 5 | 24.234 | 30.512 |
| tag_note | 5 | 0 | 0% | no | 0 | failed 5 | 25.078 | 26.092 |
| trash_and_restore | 5 | 0 | 0% | no | 0 | failed 5 | 25.015 | 26.419 |

### Engine: mobilecli

5 runs, 11 scenarios, overall pass rate 100%, 0 flaky, 0 missing. Suite wall-clock: median 203 s (min 202, max 243).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 5 | 100% | no | 0 | passed 5 | 20.693 | 23.482 |
| edit_note_title | 5 | 5 | 100% | no | 0 | passed 5 | 22.393 | 28.175 |
| first_run_offline_home | 5 | 5 | 100% | no | 0 | passed 5 | 4.697 | 5.293 |
| notebook_create_delete | 5 | 5 | 100% | no | 0 | passed 5 | 13.313 | 14.743 |
| pin_note | 5 | 5 | 100% | no | 0 | passed 5 | 20.348 | 23.26 |
| search_finds_note | 5 | 5 | 100% | no | 0 | passed 5 | 21.031 | 26.526 |
| search_no_results | 5 | 5 | 100% | no | 0 | passed 5 | 7.175 | 8.037 |
| settings_font_size | 5 | 5 | 100% | no | 0 | passed 5 | 9.704 | 12.027 |
| sort_by_title | 5 | 5 | 100% | no | 0 | passed 5 | 20.422 | 23.052 |
| tag_note | 5 | 5 | 100% | no | 0 | passed 5 | 36.261 | 41.118 |
| trash_and_restore | 5 | 5 | 100% | no | 0 | passed 5 | 29.229 | 33.429 |
