The app Reel Tracker (package io.github.sh3lan93.mobileautomator.showcase) is installed on the Android emulator. Its data has just been cleared, so the watchlist starts empty. Using the mobile-mcp tools, carry out this flow on the emulator once and check every expectation:

1. Launch Reel Tracker and wait for the "Popular films" screen.
2. Open "Watchlist" and check it says "Your watchlist is empty".
3. Go back to the popular films list.
4. Open "Search", type "Shawshank" and open "The Shawshank Redemption" from the results.
5. Check the details screen says "Not saved to your watchlist".
6. Tap "Add to watchlist" and check it now says "In your watchlist".
7. Restart the app, open "Watchlist" and check "The Shawshank Redemption" is listed.
8. Open the film, tap "Remove from watchlist" and check it says "Not saved to your watchlist".
9. Go back and check the watchlist says "Your watchlist is empty".

End your reply with one line, `RESULT: PASS` if every check held or `RESULT: FAIL` if any did not.
