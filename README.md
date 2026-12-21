# Pier

*[Deutsche Version: README.de.md](README.de.md)*

Pier is a small, self-hosted link dashboard: applications as tiles, bookmarks in categories, editing right
in the UI (drag and drop, touch included). No npm dependencies, only Node.js ≥ 22.13 (SQLite is built in),
and the frontend needs no build step. The interface is available in English and German and can be extended
with a plain JSON file (see [Adding a language](#adding-a-language)).

## Screenshots

Pages with applications and bookmarks, podcasts and news feeds, in dark and light mode (the theme follows the system
by default). The demo data is made up; podcasts and feeds are real public ones.

| Dark | Light |
|---|---|
| ![Homelab page, dark](docs/screenshots/home-dark.png) | ![Homelab page, light](docs/screenshots/home-light.png) |
| ![Podcasts page, dark](docs/screenshots/podcasts-dark.png) | ![Podcasts page, light](docs/screenshots/podcasts-light.png) |
| ![News page, dark](docs/screenshots/news-dark.png) | ![News page, light](docs/screenshots/news-light.png) |

On phones the layout adapts (tabs, two columns, swipe between pages):

<p>
<img src="docs/screenshots/mobile-home-dark.png" width="30%" alt="Phone, homelab, dark">
<img src="docs/screenshots/mobile-podcasts-dark.png" width="30%" alt="Phone, podcasts, dark">
<img src="docs/screenshots/mobile-news-dark.png" width="30%" alt="Phone, news, dark">
</p>
<p>
<img src="docs/screenshots/mobile-home-light.png" width="30%" alt="Phone, homelab, light">
<img src="docs/screenshots/mobile-podcasts-light.png" width="30%" alt="Phone, podcasts, light">
<img src="docs/screenshots/mobile-news-light.png" width="30%" alt="Phone, news, light">
</p>

## Quick start

With Docker or Podman (recommended). Download [`compose.yml`](compose.yml) into an empty folder; it uses the
prebuilt image `ghcr.io/zniehna/pier-dashboard`, nothing has to be built:

```sh
docker compose up -d
docker logs pier          # shows the setup code for the first sign-in
```

Without a container:

```sh
npm start                 # http://localhost:5005, data in ./data
```

Open `http://localhost:5005`, enter the setup code and create the first account (it becomes the administrator).

Environment variables:

| Variable | Meaning |
|---|---|
| `PORT` | Port, default `5005` |
| `DATA_DIR` | Data directory, default `./data` (`/data` in the container) |
| `SETUP_CODE` | Fixed setup code instead of a random one (at least 8 characters) |
| `TRUSTED_PROXIES` | Comma-separated addresses (e.g. `127.0.0.1,::1`). Only these senders are believed when they send `CF-Connecting-IP` / `X-Forwarded-Proto`. Default: any private network |
| `PUBLIC_IP_URL` | Service that returns the server's public IP (default `api.ipify.org`); `off` disables it, see "External address" |

## Settings

The version next to the Settings heading comes from the running Pier server. Select it to open the
corresponding release notes on GitHub in a new tab.

Everything else is set in the UI under ⚙. Settings are stored in the database in `data/` (not in the
repository). Defaults live in `config.default.json`; values set in the UI override them.

Behind a domain (e.g. a Cloudflare Tunnel) the domain must be listed under **Allowed host names**, otherwise
the server answers `421`. For the first setup open Pier by IP address or `localhost`, which always works.

## Using Pier

- **Pencil button** (edit, next to the gear; a check mark ends editing) toggles edit mode: handle `⠿` to sort
  (bookmarks can also be moved between categories), `✎` to change, `＋` to add.
- **Save unconfirmed** means the save response was lost or unreadable. Pier checks connectivity for up to
  three seconds and keeps the editor open. Copy any input you want to keep, reload the page and check
  the entry before saving again.
- **Search:** key `/` focuses the field, Enter opens the first match; with no match the web is searched.
- **Icons:** `di:proxmox` ([Dashboard Icons](https://github.com/homarr-labs/dashboard-icons)), `mdi:home`
  (Material Design Icons) or an image URL. Uploading images is not supported; they must be reachable under an
  address. Dashboard Icons and MDI are loaded from the jsDelivr CDN.
- **News button:** the "DLF" button next to the search (icon only on phones) plays the latest news broadcast of
  Deutschlandfunk, a German public radio station (5–10 minutes, official podcast "Die Nachrichten", in German). The
  server only reads the small feed; your browser loads the audio directly from the broadcaster. By default it is
  shown only when the interface language is German; it can be set to automatic, always on or off in the settings.
- **News feeds:** a "News" section on every page (in edit mode with "＋ Feed"). RSS and Atom feeds appear as cards
  with a scrollable list; columns (at most) and visible items are set in the settings (default 3 and 5), narrow
  screens automatically get fewer columns. Feeds are only loaded when their page is shown.
- **Podcasts:** a "Podcasts" section with an audio player that remembers the position per episode.
- **External address:** an application can have an external address next to the local one (e.g. via the tunnel).
  Whoever is not on the home network gets the external one; without an external address the local one is always
  used. "On the home network" means a direct access (LAN, WireGuard) or an access through the tunnel from your own
  public IP. The server asks `api.ipify.org` for this IP every 5 minutes (only the server's address leaves the
  machine); `PUBLIC_IP_URL=off` disables it, `PUBLIC_IP_URL=<url>` uses another service.
- **Availability dots:** for internal addresses (10.x, 172.16–31.x, 192.168.x, 100.64.x, fc00::/7) a small dot shows
  whether the service answers (TCP connection to the port, green/red). From outside, internal addresses without an
  external address are red. Addresses on the device itself (`127.0.0.1`, `localhost`) are checked by the browser.
  Public sites get no dot. Can be switched off in the settings.
- **Note:** key `N` (Esc saves and closes; in the search field first Esc or `Alt+N`) opens a note page. A yellow "N"
  next to the clock shows that a note exists. One note per user, not part of the export.
- **Pages:** less used entries can be moved to additional pages (tabs; on a phone swipe in the middle of the screen).
- **Settings** (⚙): title, language, theme, accent colour, font, web search, clock and time zone, host names,
  export/import as a bookmarks file (HTML in Netscape format with applications, categories, bookmarks and settings;
  browsers can read it as well). The import also understands files from Firefox, Chrome and Edge and asks which
  folder goes into which category (duplicates are skipped, matching `di:` icons are suggested). Old JSON backups
  can still be imported. A complete backup is the file `data/dashboard.db`.
- **Emergency file:** a single HTML file with the links of the first page, without scripts. Keep it on your phone so
  the links stay reachable when the server is down.

## Language

Under ⚙ → Language you can choose "Automatic" (default) or a fixed language. "Automatic" uses the language of
the browser (`Accept-Language`); if there is no matching language file, English is used. The setting is stored per
user. Server messages, the export and the emergency file follow the same language.

### Adding a language

1. Copy `public/locales/en.json` to `public/locales/<code>.json`, e.g. `fr.json` (the code is the BCP 47 language
   code, e.g. `fr`, `pt-BR`).
2. Set `"_name"` to the name of the language in that language (`"Français"`); it is shown in the language list.
3. Translate the values. Keep the keys and the placeholders such as `{name}` or `{n}` unchanged. A value that starts
   with `@` refers to another key and should stay as it is.
4. Restart Pier. The language shows up in the settings; nothing else has to be changed.

Texts missing in a language file fall back to English. `npm test` checks that every language file has the same keys
and placeholders as `en.json`.

## Running with Docker or Podman

The recommended way is the included `compose.yml`. On Proxmox it runs well in a small Debian LXC with Docker
(container option `nesting=1,keyctl=1`, 512 MB RAM are enough).

- **Data:** database and settings live in the volume `pier-data` (`/data` in the container). In addition, the
  settings offer an export under "Backup" (without users, note and "Allowed host names").
- **Log and setup code:** `docker logs pier`.
- **Update:** `docker compose pull && docker compose up -d`. The volume stays untouched. Images are built
  automatically for every release (amd64 and arm64) and published to the GitHub Container Registry; you never have
  to build anything yourself. (To build from source anyway: `docker build -t pier .` and point `image:` at it.)
- **Locked out (too many failed attempts):** `docker restart pier` lifts all lockouts; they only live in memory.
- **Forgotten password:** `docker exec -it pier node scripts/user.js reset <name>`.
- **Cloudflare Tunnel:** add a route to `http://<host-ip>:5005` in your existing tunnel; a separate `cloudflared`
  inside the container is not needed. For the lockouts the app uses the real IP from `CF-Connecting-IP` when the
  request comes from the local network. Then enter your domain under ⚙ "Allowed host names".
- **Never replace an existing database while the container runs** (the old WAL would overwrite it). To restore,
  import the export instead.

## Users and sign-in

- **First setup:** a new instance shows a setup dialog and asks for a **setup code**. The server creates it at
  start and writes it to the log (`docker logs pier`, line `Setup code for the first sign-in: …`); alternatively set
  it with the environment variable `SETUP_CODE`. Whoever knows the code and fills in the dialog becomes
  administrator. Once a user exists, the code is no longer needed.
- **User management** (⚙ → Manage users, administrators only): create users (role *User* or *Administrator*), reset
  passwords, delete users. New and reset users get a one-time password (valid 7 days, shown only once) and choose
  their own at the first sign-in. The last administrator cannot be deleted.
- **Changing the password:** everyone can do it themselves (⚙ → Change password). At least 9 characters, no common
  passwords. All other sessions end.
- Every user has their own applications, bookmarks and settings. Server settings (host names) apply to everyone.
- **Command line** (also for lock-outs): `node scripts/user.js list | create <name> <admin|user> | reset <name> | adopt <name>`.
  The password can be given with `NEW_PASSWORD=…`, otherwise a one-time password is generated.

## Security

- Passwords: scrypt (N=2^15) with salt, constant-time comparison; sign-in answers the same for a wrong user and a
  wrong password.
- Sessions: random token in a cookie (`HttpOnly`, `SameSite=Strict`, `Secure` behind HTTPS), stored only as a hash in
  the database. They expire after 7 days of inactivity or 30 days in total; password change, reset and deletion end
  sessions.
- Without sign-in every path under `/api/` answers only `401`, unknown ones included.
- Protection against guessing: lockouts with growing wait time per user+IP, per IP and per user; request limit per
  IP. Behind the Cloudflare Tunnel `CF-Connecting-IP` counts.
- CSRF: `SameSite=Strict`, header `X-Dashboard` and checks of `Origin` / `Sec-Fetch-Site`. Host check against DNS
  rebinding.
- Limits: request size (2 MiB by default, 96 MiB for full restores), number of entries per user, time limits for slow connections.
- Security-relevant events (sign-ins, failed attempts, user changes) are written to the log as JSON lines, never
  passwords.
- A layer such as Cloudflare Access in front of Pier remains a sensible second line of defence.

## Tests

```sh
npm test
```

## AI assistance

Pier was developed with the help of AI (Claude Code by Anthropic). The maintainer decides what is built, tests
every change in the browser, and the automated test suite runs on every push. Treat it like any other young
project: read the [security notes](#security) and report problems through the
[security policy](SECURITY.md) or as an issue.
