# Tracely

Tracely is a Chrome side panel that traces a reported bug to the code and the user flow behind it. It uses your own model: a local Ollama model, or your own Anthropic, OpenAI, Gemini, Grok, or OpenAI-compatible key. A small companion service does the repository and model work, and the extension is the interface.

> **Status: slices 1–8.** Investigate a symptom, find risks in a diff, directory, or whole repo, a static code map with inferred flows, test runs and drafts, browser context (issue pages, localhost errors), and repository maintenance. There is no Tracely backend and no telemetry: everything runs in the extension and the local companion. See `prd.md`, `ui-design.md`, and `docs/superpowers/specs/`.

## Requirements

- macOS, Linux, or Windows; Chrome or Chromium 120+; Node 20+; git 2.28+
- Optional: [Semgrep](https://semgrep.dev), used only when the repository has its own `.semgrep.yml`, `.semgrep.yaml`, or `.semgrep/` rules
- One of:
  - [Ollama](https://ollama.com) running locally, for example after `ollama pull qwen2.5-coder`
  - an API key for a supported provider

## Setup

```bash
npm run setup          # npm install + build + install-host
```

Or step by step: `npm install`, `npm run build` (companion/dist and extension/dist), then `npm run install-host` (registers `com.tracely.companion` with every Chrome or Chromium profile found; on Windows it also writes the HKCU registry keys).

1. Open `chrome://extensions`, turn on **Developer mode**, and click **Load unpacked**. Choose `extension/dist`.
2. Check that the extension ID matches `extension/extension-id.txt`. The native host only accepts that ID.
3. Click the Tracely toolbar icon to open the side panel.

After changing code, run `npm run build` and then reload the extension. You only need to rerun `install-host` if the repository moves.

## Using it

**Connect a repository**

Paste a Git URL, or give an absolute folder path.
- With a Git URL, Tracely makes its own depth-1 clone the first time you analyze.
- If a GitHub, GitLab, or Bitbucket repository is open in your active tab, Tracely offers to connect it. This works once page detection is on.

**Settings (⚙ in the header)**

Settings apply to every repository.
- **Models & providers**
  - Add keys for Anthropic, OpenAI, Gemini, or Grok.
  - Point Tracely at Ollama or at an OpenAI-compatible server.
  - Pick one default model.
- **Git & Jira access:** add one GitHub token and one GitLab token (gitlab.com or self-managed). Each is checked against its host and shows the account it belongs to. Tracely uses the matching token for a repository's host automatically. You can also turn on repository-page detection here.
  - **Local-only mode** blocks every remote provider. **Allowed providers** turns individual providers off entirely.
  - Type a model ID that the provider's list doesn't show.
  - Optionally connect Jira: your site, account email, and API token (Jira Cloud), or a personal access token with no email (Data Center). It is checked against Jira before it is saved.
- **Browser context** (each one asks for its own site permission):
  - repository-page detection
  - issue pages on GitHub, Jira, and Sentry, read only when you click **Investigate this issue**
  - a localhost recorder that keeps the last 50 console errors and failed requests of that page, read only when you click **Trace from this page**
- **Analysis:** the most tokens per request (default 100k) and per scan (default 500k), plus the line and time limits for scans. Remote models use their full context up to the per-request limit. Local models stay at 32k so they fit in memory.
- **Repositories:** see each clone's size, delete one clone or all of them, or clean up clones unused for 30 days. On a repository card you can fetch more history, pin a commit SHA as the ref, or link your own working copy so uncommitted changes can be included.
- **Editor:** VS Code, Cursor, or JetBrains.

**Investigate**

1. Click **New analysis** and describe the symptom. You can optionally add a route, error text, or steps.
2. Pick a model. Local models keep code on this machine.
3. If the symptom is only plain words, such as "checkout page is slow sometimes", with no identifier, route, quote, or error code, Tracely first asks the model to translate it into code terms and likely files. That request carries the symptom and the repository's file paths, never code. Tracely then also follows the mapped flows through the best matches, so the handler a word matched brings along the services it calls.
4. The first time you use a remote provider on a repository, Tracely asks you to confirm sending selected code to it. The panel shows how many tokens one request can carry, which is the model's context up to your per-request limit.

**Find risks**

In **New analysis → Find risks**, choose the changed files against a branch, a directory, or the whole repo. Built-in rules run locally, and Semgrep runs too if the repository ships its own rules. An optional model review covers every non-test file in scope, one function at a time, in requests of at most 12k tokens of code so each function gets a close read. Each function goes with the definitions of up to three functions it calls, marked as context, and module-level code is reviewed too. It starts with the riskiest files: rule hits, uncommitted and recently committed changes, and files on a mapped flow. In a changed-files scan, the functions that touch changed lines go first, and the model is told which lines changed. It stops at your time or token limit, and the results say how many files the model actually reviewed. A request the provider times out on or rejects with a server error is retried with backoff; if it still fails, that batch is skipped, the scan continues, and the results say how many requests were skipped. Before you start, the estimate shows the file and line counts, plus the expected tokens and number of requests.

**Flows**

The **Flows** tab lists routes inferred from source (test files are skipped). Supported frameworks are Express, Next.js, FastAPI, Flask, Spring, Go, Rails, ASP.NET, Laravel, and Actix, Rocket, or Axum. Each flow shows its call steps, linked tests, and findings. For a library with no routes, flows start at public functions that nothing else in the repository calls. Tree-sitter parses Python, Java, Go, JavaScript, TypeScript, Ruby, C#, PHP, and Rust. The map is cached per commit and marked stale when the code moves.

**Verify**

A finding can show the linked tests. **Run tests** asks first, then runs the detected command (vitest, jest, mocha, pytest, go test, Maven or Gradle, RSpec, dotnet test, PHPUnit, cargo test) without a shell, with a 5-minute limit. API keys, tokens, and cloud credentials are removed from the test's environment. A failing linked test raises confidence to high. **Draft a test** shows a test in the panel, and nothing is written to disk.

**Review**

- Findings show severity, confidence (capped at medium until verified), the inferred flow, and the exact lines cited.
- Provenance shows the provider, the model, and roughly how many tokens were sent.
- Mark a finding correct, incorrect, or dismissed. Incorrect and dismissed findings stay hidden on later runs.
- Later runs mark findings new or persisting, list the ones resolved, and flag outdated line references.
- **Open in editor** uses VS Code, Cursor, or JetBrains.

**Share**

- **Export** a whole run as Markdown or JSON from the findings header. Evidence links point at the analyzed commit on GitHub, GitLab, or Bitbucket.
- On a finding, **Copy as Markdown** or **Copy for Jira** (wiki markup).
- **Open GitHub issue** or **Open GitLab issue** opens the host's new-issue page, prefilled. Nothing is posted until you submit it there.
- **Create Jira issue** creates one issue in the project you choose, once Jira is connected. Tracely remembers the project key and issue type.

## Releasing

`npm run package:macos` builds a signed, notarized `.pkg` of the companion with its own Node runtime. `npm run package:extension` builds the Chrome Web Store zip. See `docs/release.md`.

## Development

```bash
npm test               # all workspaces
npm run typecheck
TRACELY_LIVE_OLLAMA=qwen2.5-coder:latest npm test -w @tracely/companion -- test/live-ollama
```

| Path | What it is |
|---|---|
| `shared/` | zod contracts for every native message, plus the provider types |
| `companion/` | Node stdio host: git and shallow clones (`repo/`), provider adapters (`providers/`), investigation (`investigate/`), the static code map (`analysis/`), scans (`scan/`), tests (`testing/`), and run storage in `~/.tracely` (`store/`) |
| `extension/src/background/` | Native port, credential vault, and router, the only place secrets are decrypted |
| `extension/src/panel/` | Preact side panel, in the Quiet slate theme, light and dark |
| `extension/src/recorder/` | The opt-in localhost recorder, which runs in the page |

## Measuring quality

`npm run eval:real [-- --model <name>] [repo ...]` runs the built companion against 15 public repositories in Python, JavaScript, TypeScript, Go, Java, Ruby, and PHP (`eval/cases.json`). Twelve cases are real bugs: each repository is pinned to the commit just before an upstream fix, and the labeled lines are exactly the lines that fix changed. The report shows whether each investigation reached the right code and pinpointed the fixed lines, whether the scan found the known bug (recall), and how many known-wrong findings it showed. A finding counts as a hit when it mentions the bug (keyword groups per case) and lands in the same function as the fix (for functions of 60 lines or fewer; `npm run eval:ranges` records the ranges) or near the fixed lines. Findings that aren't the known bug are checked against `labels.extra`: other bugs I verified by hand in the pinned code, by running it where possible, with a note on how each was checked. That makes a precision number possible. `--diff` runs a different benchmark: each known bug's fix is undone as an uncommitted change on top of the fixed commit, and a changed-files scan reviews just that change, like a pull request that introduces the bug. The eval uses `OPENAI_API_KEY` from the environment or `.env`, costs well under $1 with gpt-4.1-mini, and saves results to `eval/results/` (git-ignored). Don't run it in CI.

How findings are checked:
- **No bug found:** if the model shows the code already handles the symptom, the result is a "no bug found" answer that cites the lines, not a finding.
- **Second review:** every model finding gets one. A separate request rereads the whole function around each citation, plus the definitions of functions it calls, and answers three yes/no questions: is this a defect, is the reported behavior intended or documented, and does the claim depend on code that isn't shown. When the review decides a finding isn't a defect, or describes intended behavior, a scan drops it. An investigation keeps it, marked **Disputed** with the reviewer's reason, because the review sometimes rejects the real cause. Findings that need unseen code stay, marked unsure. Confirmed findings show "Checked twice".
- **Scans:** unconfirmed scan findings stay at low confidence.

## Security notes

- **Credentials:** keys and tokens are AES-GCM encrypted in `chrome.storage.local` under a non-extractable key kept in the extension's IndexedDB. They are never synced and never shown in full.
  - There is no passphrase. Anyone with access to this browser profile could use the saved tokens (PRD §7.14).
- **Git:** the companion stores no secrets. Tokens reach git in memory through `GIT_ASKPASS`, never through argv, URLs, or git config. Hooks are disabled, and submodules and LFS are skipped.
- **Remote models:** code goes to a remote model only after per-repository consent, and the companion refuses remote runs without that flag. There is never a silent fallback to another provider or model.
- **Model output:** it is schema-validated, and every piece of evidence must fall inside the exact lines Tracely sent.
- **Secrets in code:** lines that look like keys or tokens are redacted before anything reaches a model, secret files are skipped, and the count is shown in provenance.
- **Semgrep:** only the repository's own rules, with `--metrics=off`. Tracely never downloads rules.
- **Tests:** they run only after you confirm, never through a shell (on Windows, `.cmd` tools such as `npx` go through `cmd.exe` only when no argument contains shell syntax), and their output is redacted. Only toolchain variables such as `PATH`, `HOME`, and `JAVA_HOME` are passed on, so the test can't read your API keys or tokens from the environment. It still runs with your user's permissions.
- **Sharing:** GitHub and GitLab issues are only prefilled, never posted. A Jira issue is created only from an explicit click, with a token stored like the others.
- **No backend:** Tracely has no server and sends no telemetry.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Install Tracely Service" | Run `npm run build && npm run install-host`, then reload the extension |
| "Update Tracely" | The extension and the service versions differ. Rebuild both and reload |
| "The provider rejected the API key" | Replace the key in Settings → Models & providers |
| "The Git host needs a valid access token for this repository." | Replace the token in Settings → Git access (it needs read access to repository contents) |
| Anything else | Check `~/.tracely/logs/companion.log` (secrets are redacted) |
