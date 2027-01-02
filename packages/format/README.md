# @silly-rabbit/format

Parser and schema for `*.rabbit.yaml` tests, module files, run files and `rabbit.config.yaml`.

Every parser returns `{ ok: true, value }` or `{ ok: false, errors }`. Each error carries `file`, `line`, `column` and a readable `message`.

- `parseRabbitTest({ file, source, env })` and `parseRabbitModule({ file, source, env })` expand `{{ env.NAME }}` from the `env` you pass. The package never reads `process.env`; pass a filtered object.
- `parseRabbitConfig({ file, source })` validates `rabbit.config.yaml`.
- `parseRabbitRun({ file, source })` validates a run file (`fileType: silly-rabbit/run/v1`) and `resolveRunFile(run)` expands it into one `ResolvedRunRequest` per charter (one for `smoke`). It does no environment templating, so a run file cannot pull environment variables into a charter. `peekRabbitFileType(source)` reads only the `fileType`, for telling run files from test files in a directory.

JSON Schemas for editor autocomplete are generated into `schema/` by `pnpm --filter @silly-rabbit/format build`. A test fails when the checked-in files drift from the code.

## What counts as an API key value

A config file never holds a key. Give the name of an environment variable as `apiKeyEnv`. Any string in the file, in a value or in a mapping key, that matches one of these patterns is rejected, and the error never repeats the value:

| Pattern                                                                                                                  | Matches                                                                 |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `sk-` followed by 20 or more of `A-Z a-z 0-9 _ -`                                                                        | OpenAI and Anthropic style keys, such as `sk-ant-...` and `sk-proj-...` |
| `AIza` followed by 30 or more of `A-Z a-z 0-9 _ -`                                                                       | Google API keys                                                         |
| `gsk`, `xai` or `pplx`, then `-` or `_`, then 20 or more of `A-Z a-z 0-9`                                                | Groq, xAI and Perplexity keys                                           |
| A string of 32 or more `A-Z a-z 0-9` characters with at least one lower-case letter, one upper-case letter and one digit | Generic long tokens                                                     |

The `sk-`, `gsk`, `xai` and `pplx` patterns do not match when a letter, digit, `/`, `.`, `_` or `-` comes directly before them, so a URL path such as `.../sk-some-long-path-segment` is accepted. Model ids such as `meta-llama/Llama-3.3-70B-Instruct-Turbo` are accepted because they contain `-`, `/` or `.`.

The patterns are in `src/secretScan.ts`, with tests in `src/__tests__/parseHardening.test.ts`.

## Run file checks

- `mode` is required: `smoke` or `charter`. `charter` needs a non-empty `charters` list; `smoke` rejects `charters`.
- `target`, when present, must be an `http` or `https` URL. A run file has no `allowedDomains`; the server's allowlist always applies.
- `routes.include` takes concrete paths (no wildcards, query strings or fragments). `routes.exclude` takes path patterns where `*` matches one segment and `/**` matches the path and everything below it.
- `budget` takes `maxLlmCalls`, `maxUsdPerRun` and `maxSteps`, each positive. They can only lower the operator's caps.
- The API-key scan used for config files runs here too.

## Config checks

- `allowedDomains` is required. A wildcard must sit under a registrable domain: `*.example.com` is accepted, `*.com` is not.
- `baseUrl`, when present, must use `http` or `https`, and its host must be covered by `allowedDomains`. `*.example.com` covers subdomains, not `example.com` itself.
- `openai-compatible` providers need `baseUrl`. `anthropic` and `openai` providers need `apiKeyEnv`.

## Step kinds

`navigate`, `click`, `type`, `select`, `hover`, `press`, `wait` (at most 10,000 ms), `assert` (see [Assertions](#assertions)) and `module`. The keys `act`, `if` and `while` are reserved and rejected with a Phase 2 message.

## Assertions

| Assertion                              | Passes when                                                          |
| -------------------------------------- | -------------------------------------------------------------------- |
| `visible: text` or `{ role, name }`    | an element with exactly that text, or that role and name, is visible |
| `notVisible: text` or `{ role, name }` | nothing visible matches. Text matches partially and ignores case     |
| `containsText: text`                   | visible text contains it, ignoring case                              |
| `url: /path`                           | the page URL equals it                                               |
| `count: { role, name, n }`             | exactly `n` visible elements match                                   |
| `value: { target, equals }`            | the control holds that value; for a select, the option label         |
| `state: { target, is }`                | the control is `checked`, `unchecked`, `disabled` or `enabled`       |
| `axe: { minImpact, disableRules }`     | the main frame has no WCAG violation at or above `minImpact`         |
| `ai: statement`                        | the configured AI provider judges the statement true                 |

`within` and `frame` apply to `visible`, `notVisible`, `count`, `containsText`, `value` and `state`.

## Failure signals

A test fails on any HTTP response with status 400 or higher and on any uncaught page error. To expect one, opt in at the top of the test file:

```yaml
allowHttpStatuses: [401, 404]
allowPageErrors: ["ResizeObserver loop"]
```

`allowHttpStatuses` takes codes from 400 to 599. `allowPageErrors` takes substrings of the error message.
