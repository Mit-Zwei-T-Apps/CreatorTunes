# Creator Tunes

A music player for streamers and YouTubers for songs from the YouTube Audio Library – with library, playlists, favorites, search and wishlist. Not affiliated with YouTube or Google.

- The app contains **no** audio files. You download songs yourself via "Open Audio Library".
- New files in the download folder are added to the library automatically.
- The **catalog** (title, artist, genre, mood, length only) comes from the `CreatorTunes-Catalog` repo. "Refresh" reloads it.
- "Suggest on GitHub" opens a pre-filled GitHub issue in your browser.
- The interface is English by default and can be switched to German under Settings → Language.

## Build the installers

On GitHub: **Actions → Build Installers → Run workflow**. When the run is finished, the installers for Windows (.exe), macOS (.dmg) and Linux (.AppImage) are under "Artifacts".

## Configuration

The owner and name of the catalog repo are set in `src/config.js` and can also be changed in the app under Settings.
