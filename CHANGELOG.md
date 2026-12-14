# Changelog

## Unreleased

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
