## Notesnook case study: replay results

### Engine: legacy

5 runs, 11 scenarios, overall pass rate 36.4%, 0 flaky, 0 missing. Suite wall-clock: median 333 s (min 322, max 342).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 5 | 0 | 0% | no | 0 | failed 5 | 36.147 | 37.923 |
| edit_note_title | 5 | 0 | 0% | no | 0 | failed 5 | 26.292 | 29.399 |
| first_run_offline_home | 5 | 5 | 100% | no | 0 | passed 5 | 13.271 | 13.949 |
| notebook_create_delete | 5 | 5 | 100% | no | 0 | passed 5 | 48.248 | 48.645 |
| pin_note | 5 | 0 | 0% | no | 0 | failed 5 | 24.613 | 30.894 |
| search_finds_note | 5 | 0 | 0% | no | 0 | failed 5 | 25.376 | 31.135 |
| search_no_results | 5 | 5 | 100% | no | 0 | passed 5 | 21.059 | 21.488 |
| settings_font_size | 5 | 5 | 100% | no | 0 | passed 5 | 41.749 | 42.158 |
| sort_by_title | 5 | 0 | 0% | no | 0 | failed 5 | 25.532 | 29.842 |
| tag_note | 5 | 0 | 0% | no | 0 | failed 5 | 25.588 | 26.657 |
| trash_and_restore | 5 | 0 | 0% | no | 0 | failed 5 | 26.214 | 26.521 |

### Engine: mobilecli

4 runs, 11 scenarios, overall pass rate 100%, 0 flaky, 0 missing. Suite wall-clock: median 231 s (min 205, max 253).

| Scenario | Runs | Passed | Pass rate | Flaky | Missing | Outcomes | Median s | p90 s |
|---|---|---|---|---|---|---|---|---|
| create_note | 4 | 4 | 100% | no | 0 | passed 4 | 23.067 | 24.603 |
| edit_note_title | 4 | 4 | 100% | no | 0 | passed 4 | 24.941 | 28.21 |
| first_run_offline_home | 4 | 4 | 100% | no | 0 | passed 4 | 5.349 | 5.676 |
| notebook_create_delete | 4 | 4 | 100% | no | 0 | passed 4 | 14.852 | 15.792 |
| pin_note | 4 | 4 | 100% | no | 0 | passed 4 | 22.676 | 25.238 |
| search_finds_note | 4 | 4 | 100% | no | 0 | passed 4 | 23.159 | 24.791 |
| search_no_results | 4 | 4 | 100% | no | 0 | passed 4 | 7.674 | 8.106 |
| settings_font_size | 4 | 4 | 100% | no | 0 | passed 4 | 11.449 | 13.409 |
| sort_by_title | 4 | 4 | 100% | no | 0 | passed 4 | 23.022 | 24.349 |
| tag_note | 4 | 4 | 100% | no | 0 | passed 4 | 39.329 | 42.777 |
| trash_and_restore | 4 | 4 | 100% | no | 0 | passed 4 | 32.103 | 35.445 |

### Harness errors

- `case-study-mobilecli-3`: no meta.json
