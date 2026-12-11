# Security policy

Forestar stores people's notes and their AI API keys, so we take security reports seriously.

## Reporting a vulnerability

**Please do not open a public issue.** Report privately through GitHub instead:

1. Go to the repository's **Security** tab.
2. Click **Report a vulnerability** (GitHub private vulnerability reporting).
3. Describe the problem, how to reproduce it, and the impact you expect.

We aim to acknowledge reports within 3 working days and to share a plan for a fix within 10 working days. We'll credit you in the release notes unless you'd rather stay anonymous.

## Scope

In scope:

- The Go API in `server/` (auth, sessions, sync, realtime, AI proxy, key encryption).
- The web app and PWA in `src/` and `app/`.
- Anything that could expose another user's outline, session or AI key.

Out of scope:

- Issues that need a compromised device or browser.
- Self-hosted instances running with unsafe settings, such as `FORESTAR_AI_ALLOW_PRIVATE=true` on a public server or a leaked `FORESTAR_SECRET_KEY`.
- Missing best-practice headers without a demonstrated impact.

## Supported versions

Only the latest version on `main` receives security fixes.

## Hardening notes for self-hosters

- Generate `FORESTAR_SECRET_KEY` with `openssl rand -base64 32`, keep it secret, and back it up: without it, saved AI keys can't be decrypted.
- Run with `FORESTAR_ENV=prod` behind HTTPS so session cookies are `Secure`.
- Keep `FORESTAR_AI_ALLOW_PRIVATE` unset in production; it guards against the server being used to reach internal addresses.
