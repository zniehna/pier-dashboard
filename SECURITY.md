# Security policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's private reporting instead:
**Security → Report a vulnerability** on this repository.

Include what you found, how to reproduce it and which version or image tag you used. You will get an answer as soon
as possible; this is a hobby project, so please allow a few days.

## Scope

Pier is meant to run on a home network or behind a reverse proxy / tunnel such as Cloudflare. Everything that arrives
from outside is treated as hostile (see the "Security" section of the README). Reports about the following are
especially welcome: authentication and session handling, request forgery (CSRF, SSRF through feed and podcast
fetching), injection into exported HTML files, and anything that leaks data between users.
