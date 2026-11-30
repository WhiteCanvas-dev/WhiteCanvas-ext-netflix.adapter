**English** | [日本語](README.ja.md)

# Netflix Adapter

Recognizes Netflix links you register as web bookmarks and reads the title information from the page. It works with the core "Web ブックマーク登録" (Web bookmark) extension, which fetches the page title and thumbnail.

## What it does

- Shows the Netflix icon on bookmarks from `netflix.com`. Title pages are `netflix.com/title/<number>` (with or without a region such as `/jp/`) or `netflix.com/browse?jbv=<number>` (the URL when you open a title from the browse screen; the information is read from `netflix.com/title/<number>`)
- Reads the title, year, rating, genre, number of seasons, cast, director, creator, and synopsis from the title page and shows them in the right panel. Items the page does not have are left out
- The "Title" item in the right panel shows only the title (without "Watch … | Netflix")
- Records the site name, so `site:Netflix` finds these bookmarks. In the search suggestions, `site:` is under `ext:`
- Makes the title, cast, and synopsis searchable
- Adds a "Refresh info" button to its section of the right panel. It fetches the details, the title, and the thumbnail again. "Refresh Metadata" in the right-click menu does the same

## How to use

Register a Netflix title page URL with the Web bookmark button in the icon panel. Nothing else is needed.

## Good to know

- The name in the list is the page title as the "Web ブックマーク登録" extension fetched it, so it can still include "Watch … | Netflix". Rename it if you like.
- The details are in the language of the page. The page follows the region in the URL and the display language of WhiteCanvas.
- Playback pages (`netflix.com/watch/…`) need sign-in and are not read.
- It needs the "Web ブックマーク登録" extension. In the Extension panel, it is listed under that extension.
- This extension is not bundled with WhiteCanvas.

## Source

Start with `manifest.json` and `plugins/main.js`.
