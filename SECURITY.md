# Security Policy

## Supported versions

This is a solo-maintained, pre-1.0-in-spirit open-source project with no LTS or backport
branches. Security fixes land on `main` only — there is no older release line that gets
patches. Run the latest `main` if you want fixes.

## Reporting a vulnerability

Please use [GitHub Security Advisories](https://github.com/hcuffy/silly-rabbit/security/advisories/new)
("Report a vulnerability" on the repo's Security tab) rather than a public issue. This
gives us a private channel to discuss and fix before disclosure.

> Private vulnerability reporting is not yet enabled on this repo as of this writing —
> that's a repo-settings toggle for the maintainer to flip, not something a reporter can
> control. Until it's on, email is the fallback: open a regular GitHub issue asking for a
> contact channel, or check the repo owner's GitHub profile for a public contact.

## Data handling — self-hosted, with optional AI providers

Silly Rabbit is a self-hosted tool. There is no hosted service or managed backend.

- **Stored locally:** screenshots, videos, Playwright traces, accessibility-tree snapshots and
  console/network evidence go to your MongoDB instance and local filesystem. Traces contain page
  content, network traffic and live session cookies. They are written with owner-only
  permissions, and password fields are cleared before tracing starts. Treat them like
  credentials.
- **Target app credentials** stay in your `.env` and local `.silly-rabbit/` directory. Silly
  Rabbit sends them to the target app to log in. It does not put them in AI prompts itself,
  but anything the target app shows on screen can reach a provider as described below.
- **Network binding:** the backend listens on `127.0.0.1` unless you set `HOST`.

### What AI providers receive

Without a configured provider, no page data is sent to any AI service. With one, these are
sent when the matching feature runs:

| Feature                                              | Data sent                                                                                                      |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Judging a changed screen                             | Charter text, screen id (derived from the URL), masked accessibility-tree diff                                 |
| Judging with a vision-capable model                  | The above plus a screenshot of the screen                                                                      |
| Judging with a video-capable model (`gpt-6.3-astra`) | The above, with the full run recording instead of a screenshot                                                 |
| Agent mode                                           | Goal, page URL and title, accessibility snapshot, recent actions, and screenshots when the model asks for them |
| Explorer, session replay, feature documents          | Accessibility snapshots, element names, check descriptions and console errors                                  |

Masking and redaction are best effort. Screenshots, videos and traces are not masked.

### Who receives it

| Provider   | Enabled by                | Destination                                                                                                  |
| ---------- | ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Anthropic  | `ANTHROPIC_API_KEY`       | Anthropic API, through the official SDK                                                                      |
| OpenAI     | `OPENAI_API_KEY`          | `https://api.openai.com/v1`                                                                                  |
| xAI        | `XAI_API_KEY`             | `https://api.x.ai/v1`                                                                                        |
| Claude CLI | `CLAUDE_CLI_ENABLED=true` | Your local `claude` binary (`CLAUDE_CLI_PATH`), which sends prompts to Anthropic under that login. Text only |

With routing `auto` (the default), the backend and MCP server pick the cheapest configured
provider for the needed tier, so **adding a second key can change who receives your target
data**. The `explore` CLI judges with Anthropic only.

### Disabling or restricting providers

- **Disable a provider:** unset its key, or leave `CLAUDE_CLI_ENABLED` unset, and restart.
- **Restrict to one provider:** configure only that one. This is the only restriction that
  covers every feature. The per-run `routing` option (`anthropic`, `openai`, `xai`,
  `claude-cli`) pins the run it is set on, not explorer runs, replays or feature documents.
- **Send nothing:** configure no provider. Check your shell environment as well as `.env`.

### Other outbound traffic

Your MongoDB instance (`MONGO_URI`), the target app and whatever its pages load, and the
dashboard calling its own backend (`VITE_API_BASE_URL`).

## No telemetry

Silly Rabbit includes no analytics, error-reporting, update-check or usage-ping code. If a
dependency bump ever introduces telemetry, that is a bug against this document — open an issue.

## Prior security work

This codebase has been through several internal audit passes over its development,
stated plainly as history, not a compliance claim: a live-run audit of the explorer
mode (D8), a dedicated session-replay security/bug audit (4 real gaps found and fixed),
an MCP-server security + CRUD-completeness audit (found and fixed a real
resource-exhaustion gap), and a delete/cancel-capability audit (found and fixed a
double-submit and a zombie-orphan race). None of this substitutes for independent
review — it's just an honest account of what's already been looked at.
