# Chrome Web Store listing: Tomari, Manga Tracker

Copy-paste text for the Web Store dashboard. Images are in [`images/`](images/); re-render them
with `./render.sh` after editing the HTML in [`src/`](src/).

## Name

Tomari, Manga Tracker

## Summary (max 132 characters)

Used as `manifest.description` in `package.json` and shown under the name in search results.

> Automatically saves your manga reading progress on MangaDex, MangaFire, Asura Scans and more. No more losing your place.

(119 characters)

## Category

Productivity (alternative: Entertainment)

## Description

```text
Never lose your place in a manga again.

Tomari is the browser companion for Tomari Manga Tracker (manga.kdonohoue.com). Read on the sites you already use, and when you reach the end of a chapter, Tomari saves it to your reading list for you. No copying chapter numbers, no bookmarks folder, no spreadsheets.

HOW IT WORKS
1. Sign in to your Tomari account.
2. Read a chapter like you normally would.
3. Scroll to the end. Tomari marks it read and syncs your progress.

A chapter only counts once you've actually reached the end and spent at least a few seconds on it, so skimming past a page or clicking through by accident won't move your progress.

FEATURES
• Automatic progress saving: finish a chapter and your saved chapter updates on its own.
• One-click tracking: open a series you aren't tracking yet and Tomari offers to add it, chapter list and all. Choose "Not now" or "Don't ask again" if you'd rather it didn't.
• Your rules for progress: save any chapter you finish, only later chapters (so rereads never move you back), or only the very next chapter (no accidental skips).
• Status badge: a small badge in the corner of the page shows whether Tomari is checking, tracking, saving or has marked the chapter read. Click it to shrink it to a dot, or turn it off.
• Pause any time: stop tracking from the toolbar popup with one click.
• Works across sites: start a series on one site and continue it on another. It all lands in one list, alongside your reading stats on the Tomari website.
• Keeps working between pages: if you move to the next chapter while a save or add is still running, Tomari picks it up on the new page and tells you when it's done.
• Never loses a chapter: if Tomari can't reach your account (offline, or signed out), it keeps the chapter you finished and saves it as soon as it can. A chapter newer than your list asks for the series to be checked for new chapters, then saves.

SUPPORTED SITES
• Asura Scans
• Atsumaru
• Comix
• MangaDex
• MangaDot
• MangaFire
• MangaNato

PRIVACY
Tomari asks for as little as it can. It only runs on the supported manga sites and the Tomari website, and its only browser permissions are storage, for your settings and saves waiting to be sent, and alarms, a timer to retry those saves. It doesn't read your browsing history or touch any other site. The only reading data it sends to your Tomari account is the series you add and the chapters you finish.

OPEN SOURCE AND SELF-HOSTABLE
Tomari Manga Tracker is open source. Questions, bug reports or a site you'd like supported? Join the Discord: https://discord.gg/WzuRuHzMGq
```

## Privacy tab

### Single purpose

> Tracks which manga chapters the user has finished on supported reading sites and saves that progress to their Tomari Manga Tracker account.

### Permission justifications

- **storage**: Saves the user's settings (paused, progress update mode, status badge on/off) and keeps in-progress saves running when the user moves to the next chapter.
- **alarms**: Retries a progress save that couldn't reach the Tomari server (offline, server down), about once a minute until it goes through. No other scheduled work.
- **Host permission, manga.kdonohoue.com**: The Tomari Manga Tracker API, where the user's reading list and progress are stored. Also lets the Tomari website detect that the extension is installed.
- **Content scripts on supported manga sites**: Reads the series and chapter on the page and detects when the user reaches the end of the chapter. Runs only on the listed sites.

### Remote code

No, the extension does not use remote code.

### Data usage

Check **Authentication information** (sign-in session for the user's Tomari account) and
**Website content** (the manga series and chapter being read on supported sites). Then certify:
not sold to third parties, not used for unrelated purposes, not used for creditworthiness.

> Before submitting: `host_permissions` in `package.json` still lists `devmanga.kdonohoue.com` and
> `http://localhost:8787`. Reviewers may ask about these; consider dropping them from the
> production build.

## Images

| File | Size | Store slot |
| --- | --- | --- |
| `images/screenshot-1.png` | 1280×800 | Screenshot 1: auto-save on chapter end |
| `images/screenshot-2.png` | 1280×800 | Screenshot 2: one-click tracking prompt |
| `images/screenshot-3.png` | 1280×800 | Screenshot 3: popup and progress modes |
| `images/screenshot-4.png` | 1280×800 | Screenshot 4: status badge states |
| `images/screenshot-5.png` | 1280×800 | Screenshot 5: supported sites and privacy |
| `images/promo-small.png` | 440×280 | Small promo tile |
| `images/promo-marquee.png` | 1400×560 | Marquee promo tile |
| `../public/icon-128.png` | 128×128 | Store icon |

The manga in the screenshots ("The Lantern Keeper's Apprentice") is made up and its panels are
drawn with CSS, so the images contain no copyrighted artwork. The extension UI in them uses the
real styles from `src/content/index.ts` and `src/popup.tsx`.
