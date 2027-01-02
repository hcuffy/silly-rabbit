# Silly Rabbit

Open-source AI agent that drives a web app's UI via [Playwright](https://playwright.dev) to find issues, remembers prior runs so each run suppresses known noise and surfaces only what changed, and reports verdicts through an LLM judge rather than raw diffing. "CodeRabbit for UI."

All-TypeScript/Node monorepo (pnpm workspaces).

## How it works

Three ways to point it at a UI:

1. **Charter-scripted** — a plain-language charter (e.g. "test the locations flow") drives a fixed navigate-and-observe loop against a target screen. Findings are diffed against a remembered baseline; only new or changed states surface as a `Finding`.
2. **Feature-description-driven explorer** — point it at a named feature/section with a short description of what it does. It researches the section's UI inventory (inputs, buttons, entity fields), generates hypothesis-driven happy-path and boundary/adversarial test cases, executes them against the real UI (with marker-based rollback for anything it creates), and persists what it learns per feature so a later run doesn't re-flag behavior a human already confirmed as intended.
3. **Session-derived replay** — record a real walkthrough once (`record-session`, a CLI command driving a real browser), then replay it anytime from the dashboard. No charter or feature description needed; replays run either against the live target or against the exact responses captured at recording time.

All three modes route every verdict through the same LLM judge (`claude-sonnet-4-6` by default, escalating to `claude-opus-4-8` on low confidence) and the same safety floor, and all show up in the same run history and dashboard.

## Safety floor

- **Domain allowlist** — refuses to navigate anywhere not explicitly allowed.
- **Production-URL refusal** — a second, heuristic layer of defense in depth on top of the allowlist. Hosts with a `prod` or `production` label are always refused. `PROD_URL_PATTERNS` adds your own: `example.com` covers itself and `www.example.com`; `*.example.com` covers every subdomain.
- **Destructive-action guard** — refuses to click anything that looks like Delete/Pay/Confirm/Purchase (English and German verbs, across buttons, links, menu items, options, tabs, switches, checkboxes and list items), and refuses unnamed or icon-only controls it cannot read. One narrowly scoped, explicitly signed-off exception: the explorer's own rollback step may delete only the row it just created, and only after verifying the match by a unique test marker. With no marker field available it deletes nothing and reports cleanup-not-possible as a finding.
- **Chromium sandbox** — on by default for every browser Silly Rabbit launches. Set `CHROMIUM_SANDBOX_DISABLED=true` only in a container or CI runner that cannot provide one.
- **Budget enforcement** — a step cap, an LLM-call cap, and a hard USD-per-run cost cap.
- All of it hard-fails the run with a stated reason in `Run.error` — nothing silently proceeds past a tripped guard.

## Current state — v1.0.0

Both exploration modes are built and code-complete, including the safety floor and a dashboard to trigger runs and review results. The feature-description explorer has been run live against a real target end to end — real login, real research, real hypothesis execution, real findings persisted and reviewable, real rollback of what it created. Both modes share the same target-login setup (below).

**Dashboard access control landed** — single-password login now gates every route on Silly Rabbit's own backend (previously: none at all, anyone reaching the backend's URL could trigger runs, read findings, or dismiss them). See "Dashboard access" below. Still a personal-tool default, not battle-tested beyond localhost.

**Dashboard analytics** — findings show a new-vs-suppressed count, a judge-escalation badge (Sonnet vs Opus), and a judge-accuracy score (how often a human agreed with the judge's verdict) — each shown both for the current run and as an all-time total for that target.

**Screenshots** — every finding captures a screenshot; local storage is capped by total size, oldest deleted first once the cap is hit (`SCREENSHOT_STORAGE_CAP_MB`, see `.env.example`). Each run step also keeps a JPEG thumbnail (at most 960px wide and 200 KB, `STEP_SCREENSHOT_MAX_PER_RUN` per run, default 100), shown live in the step timeline and deleted with the run; their total is capped separately (`STEP_SCREENSHOT_STORAGE_CAP_MB`, default 200). Thumbnails show whatever the target page showed, so treat that directory as sensitive. Run videos have their own cap (`VIDEO_STORAGE_CAP_MB`, default 2048).

**Hosting** — not deployed anywhere yet. Env-driven groundwork is in place (`TRUST_PROXY`, `COOKIE_SECURE`, `COOKIE_SAME_SITE`, all default to safe localhost behavior) — see `MILESTONES.md`'s Hosting checklist for the actual flip-list once there's a real URL to point at.

Honest gaps: two validation items are still open — confirming target-shape assumptions (literal ID format in URLs, query-parameter handling) against a real target hasn't been closed yet. (A third, locale-specific relative-time masking, has since been confirmed and fixed.) This is a young project; expect rough edges.

## Quickstart

```bash
git clone git@github.com:hcuffy/silly-rabbit.git && cd silly-rabbit
cp .env.example .env
pnpm install
pnpm build          # compiles the workspace packages; rerun after pulling changes
pnpm db:up          # Mongo, via Docker Compose v2 (docker compose up -d also works)
```

That's the whole prerequisite for the paths below. The CLI and the backend read the `.env` file in the repo root. Dev-hygiene commands (typecheck/lint/test) are in [`CONTRIBUTING.md`](./CONTRIBUTING.md), not required just to run Silly Rabbit.

## Open the dashboard

Set `DASHBOARD_PASSWORD` in `.env` (required, see [Dashboard access](#dashboard-access-silly-rabbits-own-backend)), then:

```bash
pnpm dev            # backend and frontend together
```

The backend listens on `127.0.0.1` only. Set `HOST` (for example `HOST=0.0.0.0`) to expose it on your network deliberately.

Open <http://localhost:5173> and log in with that password. The backend prints `Silly Rabbit backend ready at http://localhost:8000` once it is listening.

## Try it now (zero-config)

One command needs no `.env` edits, database or API key (after `pnpm install`, `pnpm build` and the Chromium install below). It uses the bundled mock target while `TARGET_BASE_URL` is unset:

```bash
pnpm --filter driver explore --test tests/demo-locations.yaml
```

No target app, no API key — this drives a bundled fake target via Playwright route interception (no real network call). Chromium is required once:

```bash
pnpm --filter driver exec playwright install chromium
```

### MCP client (Claude Code, Cursor, and similar)

The trial server is `@silly-rabbit/mcp`. It is **not published to npm yet**. From a clone, after Quickstart's `pnpm install` (Mongo is not required for this path):

```bash
pnpm --filter @silly-rabbit/mcp build
```

Point the MCP client at stdio command `node` with argument `<repo>/packages/mcp/dist/index.js`. Then ask: _Run a charter against the bundled demo target: test the locations flow._ `trigger_charter_run` returns `{runId, status: "RUNNING"}` immediately — poll `get_charter_run`. Omit `targetBaseUrl` to use the bundled mock. Findings in the result carry a `trialMode` label; history lives in a local JSON file, not Mongo.

### Or, without an MCP client

The CLI path still records a Run document in Mongo, so keep Quickstart's `pnpm db:up`. No target app and no API key:

```bash
# 1. Learn a baseline against the demo target
pnpm --filter driver explore --charter "test the locations flow" --run demo-1
```

```bash
# 2. Same charter, a deliberately changed variant — detects a real regression
pnpm --filter driver explore --charter "test the locations flow" --run demo-2 --variant changed-regression
```

Run 1 prints `"newBaselines": 1, "findings": []` — it just learned what the screen looks like. Run 2 prints a `STATE_DIVERGENCE` finding — a real structural change, correctly detected. Without `ANTHROPIC_API_KEY` set, its `verdict` shows `NEEDS_HUMAN` with a plain "judge unavailable, set ANTHROPIC_API_KEY to enable full judging" reason instead of a reasoned verdict — that's the deterministic-only fallback working as intended, not a broken run. Set `ANTHROPIC_API_KEY` in `.env` to get a real reasoned verdict on divergences like this one.

`pnpm --filter driver explore --help` shows the full option list and both commands above.

**Exit codes.** `0` means passed. `1` covers everything else: findings that trip the gate, a failed or unloadable YAML test, an empty test set, an invalid run file, and usage or runtime errors (bad flag, MongoDB unreachable after about 3 seconds). Errors print without a stack trace; set `DEBUG=1` to see it.

**Failure gate.** `--fail-on any` (default) counts new and recurring findings, so run 2 above fails a CI step. `--fail-on new` counts first sightings, reappearances, and recurring regressions or needs-human findings nobody has triaged. `--fail-on never` ignores findings. Dismissed and resolved findings never fail a run. A change judged intended does not fail the run that judges it, but counts as a known finding under `any` if it recurs.

`--fail-on-severity low|medium|high|critical` fails only on findings at or above that severity. Findings without a severity still count, as do issues a human confirmed. Without the flag, every severity counts except `LOW` security findings (such as a missing `Referrer-Policy` header) and undecided colour-contrast checks. Medium findings, including a missing `Content-Security-Policy`, still fail.

### Run modes and `*.rabbit.yaml` run files

Every run has an explicit `mode`, stored on the `Run` (a run document without one is read as `charter`):

- `charter` (default) — the charter-scripted loop above; the judge compares each screen to its baseline.
- `smoke` — visits the target root plus any `routes.include` paths and reports only deterministic signals (console errors, HTTP errors, blank screens). It makes no LLM calls and neither learns nor compares baselines, so it needs no charter.
- `agent` — an LLM navigates toward the charter (dashboard, `POST /runs` and the full MCP server only; not the CLI or trial MCP). See [Agent mode and AI providers](#agent-mode-and-ai-providers).

```bash
pnpm --filter driver explore --mode smoke --run smoke-1
```

A run file is a `<name>.rabbit.yaml` with `fileType: silly-rabbit/run/v1`. The same file drives the CLI and the backend:

```yaml
fileType: silly-rabbit/run/v1
name: nightly locations
mode: charter # smoke | charter | agent, required
target: https://staging.example.com # optional, overrides the profile's baseUrl
profile: staging # optional saved target profile, by name or id
charters: # required for charter and agent mode, not allowed for smoke
  - test the locations flow
routes:
  include: [/locations] # concrete paths to visit in addition to the plan
  exclude: [/admin/**, /logout] # never visited; * is one segment, ** is any depth
budget: { maxLlmCalls: 10, maxUsdPerRun: 0.25, maxSteps: 20 }
recordVideo: true # optional, default true; false skips the Playwright video
allowedActions: # optional, agent mode only: tighten what the agent may do in this run
  kinds: [click, fill, press] # permitted action kinds
  targets: # permitted targets by accessible role and/or name (* matches any characters, case-insensitive)
    - { role: button, name: "Save*" }
    - { role: textbox }
```

- CLI: `pnpm --filter driver explore --config nightly` reads `./nightly.rabbit.yaml` from the directory you run the command from (anything containing `/` or ending in `.yaml` is read as a path). One run is started per charter, with `--run` as the id prefix. `--config` cannot be combined with `--charter`, `--mode` or `--profile`.
- `pnpm --filter driver explore --validate nightly` checks a run file without starting a run: it prints the normalized settings (URL credentials redacted) or the errors with line and column, exits 0 or 1, and needs no browser, database or AI provider.
- Backend: set `RUN_CONFIG_DIR` to a directory of run files, then `POST /runs/from-config` with `{ "config": "nightly" }`. The name is a bare file name inside that directory; a symlink that resolves outside that directory is refused, and the endpoint is disabled while the variable is unset.
- Video: every smoke/charter run records a Playwright `.webm` by default. CLI videos land in `<out>/videos/<run-id>.webm` (`--no-video` / `--record-video` override the run file). The backend writes `<RUN_VIDEO_DIR>/<run-id>.webm` (default `./run-videos`), flags the run `hasVideo`, and serves it with `Range` support from `GET /runs/:id/video` for the dashboard player; deleting a run deletes its video. `POST /runs` also accepts `profileId` (a saved target profile) and `recordVideo`.
- Traces: a recorded smoke, charter or agent run also saves a Playwright trace beside its video (`<run-id>.trace.zip`), starting after auto-login. `--no-video` / `recordVideo: false` turns off both. Open it with `npx playwright show-trace <file>`. The dashboard run and replay pages link the video, trace, screenshots and a Playwright export when they exist (`GET /runs/:id/trace`, `GET /runs/:id/playwright`). CLI traces are not size-capped. Traces hold page content, network traffic and session cookies, so treat them like credentials.
- Video caveats: the backend and MCP server cap the total size of `RUN_VIDEO_DIR` (`VIDEO_STORAGE_CAP_MB`, default 2048) and delete the oldest videos first once it is exceeded; CLI videos under `<out>/videos/` are not capped, so prune those yourself or turn recording off with `recordVideo: false` / `--no-video`. A recording shows everything visible on screen, including typing into login forms (password fields are masked by the browser) and the URL of every step; treat the video directory as sensitive as the target app's data.
- Scenario allowlist: `allowedActions` (run file, `POST /runs`, MCP `trigger_charter_run`) restricts an agent run to the listed action `kinds` and/or `targets`. It is checked against the element the agent actually resolved (its real role and accessible name), never the label the model claimed, and fails closed when an element cannot be identified. It sits on top of the destructive-action guard and can never weaken it. Blocked actions are logged on the run step, counted in the agent summary and shown in Run Detail. It only applies to `mode: agent`; any other mode is rejected rather than silently ignored.
- Judge video: when a run has a saved recording and the routed judge model accepts video (currently `gpt-6.3-astra`), the judge receives the recording; otherwise it gets the accessibility-tree diff plus the end-state screenshot for vision models. Run Detail shows which one the judge saw and why it fell back (no video, over the cap, unreadable, model without video support, or the provider rejecting the video). `JUDGE_VIDEO_MAX_BYTES` caps the recording size (default 20 MiB). The `video_url` request shape is an assumption until it is verified against the provider; a 400/413/415/422 on a video request is retried once without the video.
- `routes.exclude` aborts direct navigations into an excluded route and drops any observation whose final URL is excluded (redirects, `pushState`, hash changes). Percent-encoded, doubled-slash and `#!/` spellings are matched too, and in agent mode an action that lands on an excluded route is reported as blocked and the agent is sent back. Chromium still fetches a server-redirect hop before the landing page is discarded, because Playwright does not route redirect hops.
- A run file can only tighten things: budgets can lower `MAX_LLM_CALLS`, `MAX_USD_PER_RUN` and `MAX_STEPS` but never raise them, and the file has no way to widen `ALLOWED_DOMAINS` or switch off a safety guard. Unknown keys, a missing `mode`, a wrong-shaped route or an API-key-looking value are rejected with `file:line:column`.

### Authored tests

Write flows as YAML under `tests/` and run them with Playwright's retrying assertions:

```bash
pnpm --filter driver explore --test            # every test under ./tests
pnpm --filter driver explore --test tests/demo-locations.yaml
```

- Test files are `fileType: silly-rabbit/test/v1`; reusable modules are `silly-rabbit/module/v1`, take `with:` parameters as `"{{ params.name }}"`, and may include other modules.
- Steps: `navigate`, `click`, `type`, `select`, `hover`, `press`, `wait`, `assert` (`visible`, `notVisible`, `url`, `count`, `ai`).
- Targets and text match exactly, against visible elements only. A target matching more than one element fails.
- Scope an ambiguous target with `within` (`{ role, name, text }` or `{ selector, text }`), pick one match with `nth` (0-based), or enter an iframe with `frame` (its CSS selector).
- A destructive-named control needs `allowDestructive: true` on the step or the test.
- `retries: <n>` on a test (or `--retries <n>`, 0-10; the test's own value wins) reruns a failure, and passing on a retry reports `flaky`. `authProfile` starts the test from a login saved by `capture-login`.
- `--junit <path>` writes a JUnit report. `--trace on-failure|always|off` (default `on-failure`) and `--artifacts <dir>` (default `./.silly-rabbit/test-artifacts`) control traces, screenshots and videos.
- The first failed step fails the test. The command exits 1 on any failure, load error or empty test set.
- The domain allowlist, production-URL refusal and destructive-action guard apply. `assert: { ai: ... }` fails from the CLI, which configures no AI verifier.
- A test without `url` opens the base URL first, unless its first step is `navigate`.
- `press` accepts one key without modifiers: a letter, a digit, `Enter`, `Tab`, `Escape`, `Backspace`, `Delete`, `Space`, `Home`, `End`, `PageUp`, `PageDown` or an arrow key.
- `{{ env.NAME }}` values are replaced by their placeholder in the report. Values shorter than 3 characters are not redacted.
- Without `TARGET_BASE_URL`, tests run against the bundled mock target.

### Export to plain Playwright

Turn authored tests or recorded sessions into `.spec.ts` files that import only `@playwright/test`:

```bash
pnpm --filter driver explore --export-playwright tests/checkout.yaml --out ./e2e            # needs TARGET_BASE_URL
pnpm --filter driver explore --export-playwright <session-id-or-file.json> --out ./e2e/session.spec.ts
npx playwright test    # in any project with @playwright/test installed
```

- YAML tests run once against the target to resolve their locators, so they perform real actions and must pass. `assert.ai` cannot be exported.
- `BASE_URL` overrides the target origin. `{{ env.NAME }}` values are read from `process.env.NAME`; recorded passwords from `TEST_PASSWORD`.
- Session specs assert only what was recorded: every target still resolves, and clicks still reach the same URL. Add your own assertions for content.
- Exported specs do not carry the domain allowlist or destructive-action guard.

## Passive security and performance audit

Every smoke, charter and agent run also watches the browser it already drives, at no extra LLM cost and with no attack payloads. Findings use the types `SECURITY` and `PERFORMANCE`, appear in the Run Detail category filter, and show up in `get_charter_run` / `GET /runs/:id/findings`. Each run also stores a compact `performanceSummary` (pages measured, worst TTFB/FCP/LCP/CLS, slow-request, oversized-asset and failed-subresource counts).

- **Security checks:** missing `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options` (unless CSP has `frame-ancestors`), `Strict-Transport-Security` (https origins only; never `http://localhost`/`127.0.0.1`) and `Referrer-Policy`, evaluated once per origin per run (`https://localhost` and `127.0.0.1` are exempt from the HSTS check); session-looking cookies without `HttpOnly`, any cookie without `Secure` on https, `SameSite=None` without `Secure`; http subresources on https pages; `X-Powered-By` and versioned `Server` headers; sensitive query or fragment parameters (`token`, `api_key`, `apikey`, `secret`, `password`, `jwt`, `access_token`, `auth`, `refresh_token`, `id_token`, `client_secret`, `auth_code`, `reset_code`, `sig`, `signature`, `session`; a bare `code` is not flagged because promo and redirect codes are common); stack traces in 5xx html/json/text responses; links with an explicit `rel="opener"` and no `noopener`/`noreferrer`. `cookie-samesite-none-insecure` only fires where the browser keeps such a cookie: Chromium rejects `SameSite=None` without `Secure` at the browser layer, so it rarely appears in practice. CSRF-named cookies are exempt from the `HttpOnly` check because scripts must read them. Links with a bare `target="_blank"` are not reported, since modern browsers already imply `noopener`.
- **Redaction:** cookie values, query-parameter values and response bodies are never read into a finding. Findings carry the cookie name and flags, the parameter name and pathname, and the stack-trace language only. Run step URLs and generated repro-spec URLs have sensitive query and fragment values replaced with `[redacted]` before they are stored.
- **Performance checks:** TTFB, FCP, LCP, CLS, DOMContentLoaded and load time per document (measured once per page load, LCP and CLS through `PerformanceObserver`), plus per-request duration and encoded body size. Failed same-origin or script/stylesheet/font subresources are counted in the summary only, because the existing HTTP error check already reports them.
- **Tuning:** `AUDIT_SECURITY_ENABLED` and `AUDIT_PERFORMANCE_ENABLED` (both default on), `PERF_SLOW_REQUEST_MS` (2000), `PERF_MAX_ASSET_BYTES` (1048576), `PERF_SLOW_TTFB_MS` (800), `PERF_POOR_LCP_MS` (2500) and `PERF_POOR_CLS` (0.1). See `.env.example`.
- **Accessibility checks:** images without alternative text, form controls, buttons and links without an accessible name (read from Chromium's accessibility tree, hidden elements ignored) and pages without a document language. [axe-core](https://github.com/dequelabs/axe-core) adds its WCAG 2.0/2.1/2.2 A and AA rules (including colour contrast) and landmark rules, also inside visible iframes (landmark rules apply to the top page only); elements already reported by the checks above are not repeated. At most one finding per rule per page, with a count and up to three examples; no model is involved. `AUDIT_ACCESSIBILITY_ENABLED=false` turns them off; in quick launch they belong to the UI/UX pillar. Automated rules cover only part of WCAG, so this is not a full accessibility audit.
- **Limits:** this is a passive observer of the pages a run visits, not a scanner. A clean result is not a security assessment. Header findings stay one per rule and origin: when routes differ, the summary names the affected routes, and the finding resolves only after each of them was loaded again (a client-side navigation loads no headers and does not count). A request or error response from another origin is attributed to the page that was visited, so it resolves with that page's origin. Security findings and slow-request / oversized-asset findings are keyed by rule and URL, not by which screen happened to be visited first; they resolve only when their origin is visited again, that auditor is enabled, and the signal did not recur. Page metrics findings are keyed per page. Exploratory (D8) and session-replay runs are unchanged.

## Quick launch, saved logins and audit reports

The dashboard home (**New audit**) opens on a quick-launch card: paste an `http(s)://` URL, optionally describe a goal in plain English, choose which pillars to test, and click **Start audit**. A one-line summary under the field says what will run. A collapsed **Advanced options** drawer holds the run mode (automatic, charter, smoke, agent or explorer), goal or charter text, target profile, AI provider, video recording and cycle; active choices are listed while it is closed. A readiness bar shows whether a provider is ready (expand it for Claude login, API keys by name, the cheapest default model and whether the video judge can run, with the `.env` variable to set for anything missing), from `GET /providers/status`. With no provider ready, the Features pillar is disabled. The run page opens on a live **Replay** tab while the run is going and on **Findings** once it finishes, with **Details** for metadata, usage and repro specs; Markdown/JSON/HTML export appears once the run has finished. That endpoint returns booleans and model names only, never a key, prefix or length: `configured` per provider, `recommendedDefault` (the cheapest configured `fast` model) and `videoJudgeReady` (a configured provider has a video-capable judge model and `RUN_VIDEO_DIR` is available). `claude-cli` is only probed (`claude --version`, 10 s timeout, cached for 60 s) when `CLAUDE_CLI_ENABLED=true`; its credential files are never read.

| Pillar      | What it switches on                                                                                                                                 |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security    | The passive security audit (`AUDIT_SECURITY_ENABLED` still wins: a pillar can turn an audit off for one run, never on if the operator disabled it). |
| Performance | The passive performance audit and the run's `performanceSummary`, with the same operator override.                                                  |
| Features    | With a goal, an `agent` run drives the page toward it (needs a configured provider); without a goal the run is a `smoke` run.                       |
| UI/UX       | Records a video of the run so the judge can see it. There is no separate UI/UX engine: visual findings come from the same judge as every other run. |

All four are on by default; at least one is required. The same fields are accepted by `POST /runs` as `pillars` and `authProfile`, and `pillars` is stored on the run.

**Saved logins (no passwords stored).** Drop a Playwright `storageState` JSON file into `STORAGE_STATE_DIR` (default `~/.silly-rabbit/storage-states`) named like `work-login.json`. `GET /auth-profiles` lists the names only (`^[a-zA-Z0-9._-]+$`, at most 100 characters); contents are never returned or logged. Files named like a target-profile UUID, symlinks, directories and anything that resolves outside the directory are ignored or rejected. A run started with `authProfile` uses that file in place of any configured credentials or stored target-profile login. The file is read once (symlinks are refused at open time), must be a valid storage-state document of at most 5 MiB, and is filtered to `ALLOWED_DOMAINS` before the browser launches, so cookies and storage for other hosts (SSO providers, third parties) are dropped. Treat these files like passwords.

**Safety still applies.** Quick launch checks the target against `ALLOWED_DOMAINS` and the production-URL guard before a run is created and answers `400` with the reason; it cannot widen either list.

**Audit reports.** `GET /runs/:id/report?format=markdown|json|html|junit` (default `markdown`) downloads a self-contained report for a completed or in-progress run as `silly-rabbit-run-<id>.md` / `.json` / `.html` / `.xml` (JUnit: active findings and explorer checks become test cases, failures for failed checks, unverified goals and checks, and `NEEDS_HUMAN` findings, skipped for skipped or timed-out checks, `[AI]` in the name when a model judged the result), with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`. It holds run metadata (UTC timestamps, duration, cost, per-model usage, judge evidence mode, pillars), the performance summary table, active (`NEW`/`RECURRING`) findings grouped by category (Security, Performance, UI/UX, Functional) and ordered by severity, and counts of resolved and dismissed findings. Every URL has `user:password@` userinfo removed and sensitive query values redacted; `Authorization`/`Cookie`/`Set-Cookie` header values, bearer tokens and JWTs in evidence text are masked, control characters are stripped, and free text is escaped so it cannot inject Markdown links or images; cookies, headers, environment values and the saved-login file path are never included, and each finding carries at most 10 console messages and 10 network errors. The HTML export is one file with inline styles, no scripts and no external assets, follows the light or dark system theme and prints; only `http:`/`https:` URLs become links, and the response also sends a `Content-Security-Policy` header. JSON and HTML include the step timeline. The same report is available to MCP clients as `export_run_report` in the full install; trial mode (`@silly-rabbit/mcp`) points to the full install for it.

## Agent mode and AI providers

Agent mode (`mode: agent`) lets a model drive the browser toward a charter. It is built to spend as few tokens as possible and to never take the model's word for the result:

- **ARIA-first observation.** Each turn the model sees a compact `page.locator("body").ariaSnapshot()`, bounded to a token budget, not raw HTML. A screenshot is attached only when the snapshot is empty or has nothing interactive, or the model asks for vision, and only vision-capable models are chosen for that turn.
- **No `data-testid` needed.** Targets are `getByRole`, `getByLabel`, `getByPlaceholder` or `getByText`, with an `nth` index to disambiguate. Coordinate clicks exist only on a turn that included a screenshot.
- **Batched actions.** The model emits 1 to 5 actions per turn (for example fill email, fill password, click submit). They run in order and stop at the first failure or navigation, then one verification observation is recorded.
- **Script-verified end states and guardrails.** Every batch is compared before and after on URL, ARIA content, console and page errors, and HTTP responses of 400 or above. Before the first action, a separate model call turns the goal and start page into `urlContains` and `textVisible` success criteria that stay fixed for the run (one extra LLM call, counted against the budget). When the model reports the goal, a script checks those criteria against the real page (`textVisible` must equal the whole text or accessible name of an element, not a field value or unselected option; `urlContains` must match whole path segments or query pairs, never the scheme or host, so `/checkout` also matches `/checkout/failed`), and the run records `goalClaimed` and `endStateVerified` separately. A hard turn cap (`MAX_AGENT_TURNS`, default 15, lowered by a run's `maxSteps`) and the LLM-call and USD budgets apply. The destructive-action guard, domain allowlist and production-URL guard apply to every click, key press and navigation.

Providers are configured on the server, never in the dashboard. Set any of these in `.env`; `GET /providers/status` reports only which are configured (never a key):

| Provider     | How to enable                                                                                      |
| ------------ | -------------------------------------------------------------------------------------------------- |
| `anthropic`  | `ANTHROPIC_API_KEY`                                                                                |
| `openai`     | `OPENAI_API_KEY`                                                                                   |
| `xai`        | `XAI_API_KEY`                                                                                      |
| `claude-cli` | `CLAUDE_CLI_ENABLED=true` (opt-in) and a logged-in `claude` binary (`CLAUDE_CLI_PATH` to override) |

The default routing is `auto` (cheapest first): routine navigation uses the cheapest configured `fast` model, escalates to `standard` after 2 consecutive no-op or failed turns and to `judge` after 4, and finding judgment starts at `standard` and escalates to `judge` on low confidence. Pick a provider in the New Run form (or `routing` on `POST /runs` and the MCP `trigger_charter_run`) to pin a run to it. Every run records the providers, models, calls, tokens and cost it used, shown in Run Detail.

The model catalog and per-million-token prices live in `packages/engine/src/llm/modelCatalog.ts`; check them against your providers before relying on cost figures. `claude-cli` runs on your local Claude login with the provider keys scrubbed from the child environment and is priced at zero here, so the budget caps count its calls, not dollars. The Claude CLI provider has no vision input and is never chosen for a screenshot turn.

### Provider safety checks

If a provider returns `pending_safety_checks` (for example OpenAI computer use), the run stops in `AWAITING_SAFETY_CONFIRMATION` and Run Detail shows the checks with Approve / Abort. It is never approved automatically: `POST /runs/:id/safety-confirm` with `{ "decision": "approve" | "abort" }` answers it, only while the run is paused. An unanswered pause aborts after `SAFETY_CONFIRM_TIMEOUT_MS` (default 15 minutes). A server restart while paused leaves the run waiting; cancel it. There is deliberately no MCP tool to approve a check.

### Model pricing overrides

`MODEL_PRICING_OVERRIDES` takes JSON such as `{"gpt-6.3-astra":{"inputPerMTok":2,"outputPerMTok":12}}` to reprice catalog models without editing code. Unknown models are rejected at startup, so a model outside the catalog stays unpriced and fails closed.

## Configure your real target

Once the zero-config demo above works, this is the next step — pointing Silly Rabbit at your own app and gating your own dashboard. Two things, independent of each other:

### Dashboard access (Silly Rabbit's own backend)

Separate from the target-app credentials below, which authenticate the agent _into the app it's testing_, not into Silly Rabbit itself.

```
DASHBOARD_PASSWORD=<a real password, yours to pick>
```

Required, no default — the backend refuses to start without it. `SESSION_SECRET` is optional: if unset, a real random secret is generated once and persisted to `.silly-rabbit/session-secret` (gitignored) so it survives restarts; set it explicitly in `.env` only if you want to control/rotate it yourself. Signed httpOnly session cookie, one global route gate. `COOKIE_SECURE`, `COOKIE_SAME_SITE`, and `TRUST_PROXY` all default to safe localhost values (`false`/`lax`/`false`) and only matter once this is ever hosted somewhere beyond localhost.

### Target login (the app under test)

How the agent authenticates _into the app it's testing_. Applies to both exploration modes. Three options — auto-login is preferred for simple form logins (session never stale); bring-your-own-login (Option C) covers SSO / OAuth / MFA / captcha apps; a single global storageState file (Option B) is the legacy fallback. Also set `ALLOWED_DOMAINS` (comma-separated hostnames) to your target's host — leaving it empty starts the backend fine but fails every real-target run's first safety check; the backend logs a warning at startup naming this exact consequence if you forget.

#### Option A — Auto-login (preferred)

Set all six vars in `.env`; the backend logs in fresh before every run. A target that needs no login needs only `TARGET_BASE_URL` and `ALLOWED_DOMAINS`:

```
TARGET_LOGIN_URL=https://your-dev-env.example.com/login
TARGET_EMAIL=test-account@example.com
TARGET_PASSWORD=...
TARGET_EMAIL_SELECTOR=[data-cy-id="email"]
TARGET_PASSWORD_SELECTOR=[data-cy-id="password"]
TARGET_SUBMIT_SELECTOR=[data-cy-id="submit"]
```

**Guardrails:** use a low-privilege throwaway account on an isolated sandbox only. Never a real or shared account. The password never appears in logs or run records.

If login fails (wrong credentials, captcha, 2FA), the run is marked `FAILED` with a clear reason and no unauthenticated page is captured. For captcha / 2FA, fall back to Option B.

#### Option B — Storage state (fallback)

Capture a session once with Playwright codegen, then point the backend at it.

**1. Capture — run from repo root:**

```bash
npx playwright codegen \
  --save-storage="$(pwd)/.silly-rabbit/auth.json" \
  https://your-dev-env.example.com
```

Log in through the browser that opens. Close it; Playwright writes the session to `.silly-rabbit/auth.json` (gitignored).

**2. Set in `.env`** (absolute path — relative paths break when backend cwd differs):

```
STORAGE_STATE_PATH=/absolute/path/to/.silly-rabbit/auth.json
```

**3. Restart the backend.** If the file is absent or the var is unset, runs proceed unauthenticated. Auto-login takes precedence when all six `TARGET_*` vars are set.

#### Option C — Bring your own login (per target profile)

For apps behind SSO, OAuth, MFA or captcha: sign in once, by hand, in a real browser window, and Silly Rabbit keeps the resulting cookies and `localStorage` for that target profile. No password is stored for this path.

**1. Capture** — from the dashboard (`POST /target-profiles/:id/login-state/capture`, then `.../capture/:captureId/confirm` once you are signed in) or from the CLI:

```bash
pnpm --filter driver capture-login --profile "<profile name or id>"
```

A headed Chromium window opens on the profile's login URL (or base URL). Sign in however the app requires, then press Enter in the terminal. The window must target a host on the profile's `allowedDomains`.

**2. Storage** — the capture is a named saved login, `~/.silly-rabbit/storage-states/<name>.json` (file `0600`, directory `0700`; override with `STORAGE_STATE_DIR`), and the profile is linked to it by name. It is the same store as the dashboard's **Saved login** list. The name comes from the profile name, and an unrelated saved login is never overwritten. The file lives outside the repo and its contents are never returned by any API response. Deleting the profile, or its saved login, removes the file unless another profile links the same name. Treat it like a password: anyone who can read the file is signed in as you. Only cookies and storage for hosts on the profile's `allowedDomains` are saved, so identity-provider (Okta, Google, …) session cookies never reach disk. Logins captured by earlier versions (`<profileId>.json`) keep working and are replaced at the next capture.

**3. Every run attaches it automatically** — charter runs, explorer runs, session replays and nav-map crawls of the active profile. Before testing, the run checks that the stored login still works and records an `authOutcome` on the run record:

| `loginStatus`     | Meaning                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `authenticated`   | Credentials logged in, or the stored login reached the app without hitting a login wall.                            |
| `expired`         | A stored login was applied but the app sent it to a login wall. The run **fails fast** — re-capture the login.      |
| `unauthenticated` | Nothing was configured and the target showed a login wall. The run continues, but its record says it is logged out. |
| `not_configured`  | No credentials or stored login for this run, and no login wall was seen.                                            |

`POST /target-profiles/:id/login-state/verify` re-checks a stored login on demand; `GET .../login-state` returns capture time and origins (never values); `DELETE .../login-state` forgets it. Auto-login credentials (Option A) take precedence over a stored login. `sessionStorage` is not captured by Playwright.

## License

MIT — see [LICENSE](./LICENSE).
