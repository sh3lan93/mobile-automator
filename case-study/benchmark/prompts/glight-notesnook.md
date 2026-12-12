/glight-generate The app is Notesnook (package com.streetwriters.notesnook), already installed on the Android emulator. Its data has just been cleared, so it opens on its first-run screens. Record this flow and save it as the scenario `create_note`:

1. Launch Notesnook. On the first-run screen tap "Get started", and continue without an account until the notes home shows "Search in Notes".
2. Create a new note and type "Created by the case study" in its body.
3. The editor fills the title with a default; clear it and type the title "CS Create Note".
4. Hide the keyboard and go back to the notes list.
5. Check the list shows the note titled exactly "CS Create Note" with "Created by the case study" under it.
6. Clean up: open that note's menu and move it to trash, and check "Note moved to trash" appears.

When the scenario is saved and validated, replay it with `glight run` and make sure it passes.
