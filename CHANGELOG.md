# Changelog

## 0.2.6 (2026-12-31)

- Reserve room for status dots when measuring application columns on initial load,
  even before connectivity checks complete.
- Keep column widths stable when a search hides the widest application.
- Version the status module URL so browsers request the updated script after an upgrade.

## 0.2.5 (2026-12-30)

- Fix application names being cut off with "…" when status dots are shown: the column width is now
  measured again after the dots appear.
- Show the running Pier version in the settings, linked to its release notes.

## 0.2.4 (2026-12-21)

- Show translated titles when adding or editing applications, bookmarks, categories, podcasts and feeds.
- If a save response is lost or unreadable, check whether Pier is reachable and keep the editor open.
  Saving is never retried automatically. Prevent duplicate submissions while a save or check is pending.

## 0.2.3 (2026-12-17)

- Preserve pages with identical titles and the title of a single page in new HTML backups.
  Older exports cannot recover page information already lost during export.
- Restore empty dashboards, settings and empty categories. Preserve spaces in URLs,
  repeated spaces in names and line breaks in descriptions.
- Cancel full restores when links were skipped or the HTML backup is incomplete.
- Allow up to 96 MiB of JSON for authenticated full restores. Other request limits are unchanged.
- Update the runtime images to Node 26.15.1 and Alpine 3.25.1.

- README: added a note that the project is developed with AI assistance.

## 0.2.2 (2026-12-14)

- The news button setting is now a choice: Automatic (on for the German interface), Always on, Off. This also
  lets you return to Automatic after an explicit choice.

## 0.2.1 (2026-12-14)

- The news button (Deutschlandfunk, German) is now on by default only when the interface language is German. The
  setting `newsButton` is `auto` by default; saving the settings without touching the checkbox keeps `auto`.

## 0.2.0 (2026-12-14)

First public release.

- Renamed to Pier.
- Runs as a small container (Docker, Podman, Compose); image built for amd64 and arm64, based on Node.js 26 LTS and
  Alpine 3.25.
- Interface in English and German, switchable per user; further languages are added with a JSON file in
  `public/locales/`.
- English README (`README.md`) and German README (`README.de.md`).
- MIT license.
