# DOOMFORGE Arena v2

<img src="web/public/icon-192.png" width="96" height="96" alt="DoomForge logo">

The judging platform for 180DC VIT Chennai's DOOMFORGE hackathon.

## How it works

- **Teams**: the super admin imports the Unstop shortlist as a CSV (`team_code, team_name, lead_name, lead_email`).
  - The team lead signs in with an email OTP, sent through SpaceMail SMTP.
  - The lead picks one of the 4 challenge repos (a one-time choice) and generates temporary invite links (time-limited, limited uses) so members can sign in without a password.
  - Members open the invite link to sign in (no password). The lead can revoke the link or sign all members out.
  - Everyone connects GitHub through the DoomBot GitHub App, so their actions in the repos are tracked.
- **PRs**: teams open any number of PRs, each using the per-repo PR template in `pr-templates/`.
  - The webhook checks the form on every PR and comments when it's incomplete.
  - The lead submits **one** PR as final. That locks the exact commit, and only that commit is sent to the Cloudflare Container scorer.
- **Marks (100)**:
  - 40 automated: locked, from the hidden tests in the container.
  - 10 document: judge.
  - 50 evaluation: judge.
  - When several judges mark a team, their scores are averaged.
  - The super admin can override any part (with a logged reason), reopen judge marks, unlock a final submission and rerun a container.
- **Portals**:
  - `/dashboard`: teams.
  - `/judge`: judge token, assigned teams only.
  - `/super-admin`: admin token.
  - Participant sessions are rejected by both portals.

## Local development

```sh
npm ci
cp .dev.vars.example .dev.vars   # fill in; DEV_PRINT_OTP=true prints OTPs to the console
npm run db:local
npm run build && npm run dev     # http://localhost:8787
npm test
```

## Layout

- `worker/src`: Hono API on Cloudflare Workers (D1 + R2).
- `web/src`: React UI.
- `migrations`: D1 schema.
- `pr-templates`: the PR forms, to be copied into each challenge repo as `.github/pull_request_template.md`.

## Rate limiting

Cloudflare Workers Rate Limiting bindings (`wrangler.jsonc` → `ratelimits`), keyed by client IP:

| Binding | Limit | Applies to |
|---|---|---|
| `RL_LOGIN` | 5 / min | super-admin and judge token login |
| `RL_AUTH` | 10 / min | OTP request/verify, invite-link join |
| `RL_API` | 180 / min | every `/api/*` call |
| `RL_WRITE` | 40 / min | every non-GET `/api/*` call |
| `RL_HOOK` | 600 / min | `/webhooks/github` |

Plus: one OTP email per address per minute, 5 wrong codes per OTP, invite links limited by time and uses. The scorer gateway has its own limiter.
