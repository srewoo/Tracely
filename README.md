# Tracely

Tracely is a Chrome side panel that traces a reported bug to the code and the user flow behind it. It uses your own model: a local Ollama model, or your own Anthropic, OpenAI, Gemini, Grok, or OpenAI-compatible key. A small companion service does the repository and model work, and the extension is the interface.

> **Version 0.3.0.** Investigate a symptom, find risks in a diff, directory, or whole repo, a static code map with inferred flows (from the UI call into the backend route), test runs and drafts, browser context (issue pages, localhost errors), and repository maintenance. There is no Tracely backend and no telemetry: everything runs in the extension and the local companion.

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
- **Git & Jira access:** add one GitHub token, one GitLab token (gitlab.com or self-managed), and one Bitbucket Cloud access token (repository, project, or workspace). Each is checked against its host and shows the account it belongs to. Tracely uses the matching token for a repository's host automatically. You can also turn on repository-page detection here.
  - **Local-only mode** blocks every remote provider. **Allowed providers** turns individual providers off entirely.
  - Type a model ID that the provider's list doesn't show.
  - Optionally connect Jira: your site, account email, and API token (Jira Cloud), or a personal access token with no email (Data Center). It is checked against Jira before it is saved.
- **Security:** an optional passphrase for saved keys and tokens (see Security notes). While it is locked, the panel shows an unlock bar.
- **Browser context** (each one asks for its own site permission):
  - repository-page detection, including your self-managed GitLab host
  - issue pages on GitHub, GitLab, Jira, and Sentry, read only when you click **Investigate this issue**. Your self-managed GitLab, Jira Data Center site, and self-hosted Sentry are recognized too; Chrome asks for access to exactly those hosts.
  - a localhost recorder that keeps the last 50 console errors and failed requests of that page, read only when you click **Trace from this page**
- **Analysis:** the most tokens per request (default 100k) and per scan (default 500k), plus the line and time limits for scans. Remote models use their full context up to the per-request limit. Local models stay at 32k so they fit in memory.
- **Repositories:** see each clone's size, delete one clone or all of them, or clean up clones unused for 30 days. On a repository card you can fetch more history, pin a commit SHA as the ref, or link your own working copy so uncommitted changes can be included.
- **Editor:** VS Code, Cursor, or JetBrains.

**Investigate**

1. Click **New analysis** and describe the symptom. You can optionally add a route, error text, or steps.
2. Pick a model. Local models keep code on this machine.
3. If the symptom is only plain words, such as "checkout page is slow sometimes", with no identifier, route, quote, or error code, Tracely first asks the model to translate it into code terms and likely files. That request carries the symptom and the repository's file paths, never code. Tracely then also follows the mapped flows through the best matches, so the handler a word matched brings along the services it calls.
4. Files are also ranked by how well their function names and paths match the symptom's words: identifiers are split (`placeOrder` → place, order), words are lightly stemmed, and common bug-report words carry their usual code spellings (login → auth, session; payment → checkout, charge). This needs no model call. The index is saved with the code map, so it is used once the map has been built.
5. The first time you use a remote provider on a repository, Tracely asks you to confirm sending selected code to it. The panel shows how many tokens one request can carry, which is the model's context up to your per-request limit.
6. A running analysis can be cancelled from the progress view. Analyses on the same repository take turns, because they share its clone; a waiting one shows as queued. Refreshing, deepening, or deleting a repository is refused while an analysis is using it.

**Find risks**

In **New analysis → Find risks**, choose the changed files against a branch, a directory, or the whole repo. Built-in rules run locally, and Semgrep runs too if the repository ships its own rules. An optional model review covers every non-test file in scope, one function at a time, in requests of at most 12k tokens of code so each function gets a close read. Each function goes with the definitions of up to three functions it calls and up to two places that call it, marked as context, and the model is told to report a failure only if a caller shown (or an entry point) can actually trigger it. Module-level code is reviewed too, and generated files (a `Code generated … DO NOT EDIT`, `@generated`, or `<auto-generated>` header) are skipped. It starts with the riskiest files: rule hits, uncommitted and recently committed changes, files on a mapped flow, past fix commits and churn over the last 180 days (when the clone has history; fetch more on the repository card), branching, and how many other files use the file. In a changed-files scan, the functions that touch changed lines go first, and the model is told which lines changed. It stops at your time or token limit, and the results say how many files the model actually reviewed. A request the provider times out on or rejects with a server error is retried with backoff; if it still fails, that batch is skipped, the scan continues, and the results say how many requests were skipped. Before you start, the estimate shows the file and line counts, plus the expected tokens and number of requests. When one problem is reported in several functions of a file, the scan shows it once with every location, and findings are ordered by severity, then confidence, then whether a second review confirmed them. Cancelling a scan keeps what the model review found so far, unchecked and at low confidence. The result says what it means: **clean** only when the model reviewed every file in scope and found nothing; **partial** when it stopped early, with the riskiest files it never reached; **rules-only** when no model ran.

**Checks beside the bug review.** Under "Also check" in the scan form (each can be turned off):

- **Config and infrastructure:** Dockerfiles (runs as root, unpinned base image, secret in `ENV`/`ARG`, `curl | sh`), Kubernetes manifests (privileged containers, host network or PID, privilege escalation, no memory limit, no readiness probe, `:latest` images; Helm templates are skipped), and SQL migrations (`ADD COLUMN … NOT NULL` without a default, dropped or renamed columns, column type changes, index builds that block writes; down and rollback scripts are skipped). If `hadolint` is installed, its rules for broken containers (missing `pipefail`, CMD not in JSON form, and similar) are added; its pinning and tidiness rules are left to your own linter.
- **Performance:** a rule finds database, cache, or HTTP calls made once per item inside a loop (N+1) in all supported languages, skipping small fixed loops, retry and paging loops, `Promise.all`, and batch APIs. The model review is also asked for N+1s, unbounded queries, and whole tables or files loaded into memory.
- **Test gaps:** how many source files in scope have a test pointing at them (by import or name; in Go, any test in the package), the riskiest ones without, and a "No test covers this file" mark on code findings.
- **Contracts:** HTTP calls in this repository's frontend code are compared with the routes of your other repositories in Tracely. A call that clearly targets one of them (by its first path segment) but matches no route, or no route with that method, is reported with the closest routes. Repositories without a code map yet are listed as not compared.
- **Dependencies (off by default):** known vulnerabilities in the versions your lockfiles pin (npm, Yarn, pnpm, Go, PyPI, Poetry, Pipfile, Cargo, RubyGems, Composer). `govulncheck` reports a Go vulnerability only when your code calls the vulnerable function (high confidence). `osv-scanner` is used when installed, otherwise the OSV.dev API. Package names and versions (never code) go to those databases, so this is off in local-only mode.

Every finding has a kind (bug, security, dependency, config and infra, performance, contract) you can filter by, and the scan summary says what each check looked at, so "nothing found" can't be mistaken for "not checked".

**Rescanning.** A finished scan has **Rescan** buttons that reopen the form with its scope and checks. With a model, Tracely remembers which files that model (and second-review model) reviewed, at which content, and what survived the second review. **Continue: review what's left** skips files reviewed before and unchanged since, shows their earlier findings again (marked "From an earlier review"), and spends the budget on the rest, so a repository too big for one scan is covered over several. **Rescan everything** reviews all of it again. The scan form shows how many files in scope are already reviewed. This works for whole-repository and directory scans; a changes scan always reviews its changes. The record is per repository and model, lives in `~/.tracely/coverage`, and is deleted with the repository.

Findings you mark incorrect or dismiss are told to later model requests on the same repository (title, file, your reason and note, newest and most relevant first, at most 20), framed as data, so the model stops repeating them.

**Team config (`.tracely/config.json`)**

Commit this file to share scan scope and dismissals with everyone who analyzes the repository:

```json
{
  "exclude": ["legacy/**", "**/*.generated.ts"],
  "include": ["src/**"],
  "dismissed": [{ "path": "src/pricing/**", "title": "rounding", "reason": "Prices are whole cents; rounding is intended." }]
}
```

`exclude` and `include` are gitignore-style globs applied to scans and to the files an investigation may send. A `dismissed` entry hides findings whose primary file matches `path` and whose title contains `title` (either may be left out, not both), and its `reason` is told to the model. The file is read as untrusted: unknown keys, a symlink, or more than 64 KB make Tracely ignore it, and the scan says so.

**Flows**

The **Flows** tab lists routes inferred from source (test files are skipped). Supported frameworks are Express, Next.js, FastAPI, Flask, Spring, Go, Rails, ASP.NET, Laravel, and Actix, Rocket, or Axum. Each flow shows its call steps, linked tests, and findings. When the frontend is in the same repository, HTTP calls in JavaScript and TypeScript (`fetch`, `axios`, Angular `HttpClient`, `ky`) are matched to these routes, including routers mounted under a prefix, so a flow starts at the UI function that makes the call. A frontend with no routes gets flows that start at each UI function calling an API. For a library with neither, flows start at public functions that nothing else in the repository calls. Tree-sitter parses Python, Java, Go, JavaScript, TypeScript, Ruby, C#, PHP, Rust, and C/C++ (through the C++ grammar). Kotlin, Swift, and Scala aren't supported: the bundled grammar package doesn't include them. The map is cached per commit and marked stale when the code moves.

**Verify**

A finding can show the linked tests. **Run tests** asks first, then runs the detected command (vitest, jest, mocha, pytest, go test, Maven or Gradle, RSpec, dotnet test, PHPUnit, cargo test, or CTest for CMake projects with a `build/` directory) without a shell, with a 5-minute limit. API keys, tokens, and cloud credentials are removed from the test's environment. A failing linked test raises confidence to high. **Draft a test** shows a test in the panel, and nothing is written to disk.

**Review**

- Findings show severity, confidence (capped at medium until verified), the inferred flow, and the exact lines cited.
- Provenance shows the provider, the model, and roughly how many tokens were sent.
- Mark a finding correct, incorrect, or dismissed. Incorrect and dismissed findings stay hidden on later runs, for good: the dismissal is kept per repository, not only in the run it was made on.
- **Model quality** (Overview tab) shows, per model and for the built-in rules, how many findings you judged and how many were incorrect (with your reasons), the rate over the last 30 days, how the second review's confirmed and disputed calls held up, and roughly how many input tokens each useful finding cost. Dismissed (won't fix) doesn't count against a model. Verdicts are kept in `~/.tracely/quality/`, so they outlive pruned runs.
- Each repository keeps its newest 50 runs, and none older than 180 days. Runs still in progress and the code map's static run are never removed.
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
npm run lint           # ESLint with typescript-eslint
npm run check          # typecheck + lint + test
TRACELY_LIVE_OLLAMA=qwen2.5-coder:latest npm test -w @tracely/companion -- test/live-ollama
```

CI (`.github/workflows/ci.yml`) runs typecheck, lint, tests on Node 20 and 22, and both builds on every push and pull request, plus weekly. It also runs `npm audit --omit=dev --audit-level=high` and a gitleaks scan of the full history (`.gitleaks.toml` allowlists the fake tokens in redaction tests and the manifest's public key).

| Path | What it is |
|---|---|
| `shared/` | zod contracts for every native message, plus the provider types |
| `companion/` | Node stdio host: git and shallow clones (`repo/`), provider adapters (`providers/`), investigation (`investigate/`), the static code map (`analysis/`), scans (`scan/`), tests (`testing/`), and run storage in `~/.tracely` (`store/`) |
| `extension/src/background/` | Native port, credential vault, and router, the only place secrets are decrypted |
| `extension/src/panel/` | Preact side panel, in the Quiet slate theme, light and dark |
| `extension/src/recorder/` | The opt-in localhost recorder, which runs in the page |

## Measuring quality

`npm run eval:real [-- --model <name>] [repo ...]` runs the built companion against 15 public repositories in Python, JavaScript, TypeScript, Go, Java, Ruby, and PHP (`eval/cases.json`). Twelve cases are real bugs: each repository is pinned to the commit just before an upstream fix, and the labeled lines are exactly the lines that fix changed. The report shows whether each investigation reached the right code and pinpointed the fixed lines, whether the scan found the known bug (recall), and how many known-wrong findings it showed. A finding counts as a hit when it mentions the bug (keyword groups per case) and lands in the same function as the fix (for functions of 60 lines or fewer; `npm run eval:ranges` records the ranges) or near the fixed lines. Findings that aren't the known bug are checked against `labels.extra`: other bugs I verified by hand in the pinned code, by running it where possible, with a note on how each was checked. That makes a precision number possible. `npm run eval:judged [-- --model <name>] [--why] [--dump file]` replays the second review on every scan finding you have judged useful or incorrect, and reports how many real bugs and false alarms a scan would show; it is how second-review changes are measured on your own code. `npm run eval:rank` needs no key and spends nothing: it reports where each known bug's file lands in a scan's review order with and without the defect-risk signals, which is what decides what gets reviewed when a scan hits its time or token limit. `--diff` runs a different benchmark: each known bug's fix is undone as an uncommitted change on top of the fixed commit, and a changed-files scan reviews just that change, like a pull request that introduces the bug. The eval uses `OPENAI_API_KEY` from the environment or `.env`, costs well under $1 with gpt-4.1-mini, and saves results to `eval/results/` (git-ignored). Don't run it in CI.

How findings are checked:
- **No bug found:** if the model shows the code already handles the symptom, the result is a "no bug found" answer that cites the lines, not a finding.
- **Second review:** every model finding gets one. A separate request rereads the whole function around each citation, the definitions of functions it calls, and up to two places that call it, and answers: is this a defect, is the reported behavior intended or documented, can a triggering input actually arrive from the callers shown (or an entry point), and does the claim depend on code that isn't shown. In Settings → Analysis you can give it its own, stronger model; it reads only a few excerpts per finding, so this costs little. A scan hides the findings it could not confirm behind "N the second review couldn't confirm" (the JSON export keeps them). When the review decides a finding isn't a defect, or describes intended behavior, a scan drops it. An investigation keeps it, marked **Disputed** with the reviewer's reason, because the review sometimes rejects the real cause. Findings that need unseen code stay, marked unsure. Confirmed findings show "Checked twice".
- **Scans:** unconfirmed scan findings stay at low confidence.

## Security notes

- **Credentials:** keys and tokens are AES-GCM encrypted in `chrome.storage.local`. They are never synced and never shown in full.
  - By default the key is a non-extractable key in the extension's IndexedDB, with no passphrase: anyone with access to this browser profile could use the saved tokens.
  - With a passphrase (Settings → Security), the key is stored only wrapped by a PBKDF2-SHA-256 key (600,000 iterations). Unlocking keeps it in `chrome.storage.session`, in memory, until you lock or Chrome quits. A copy of the profile holds nothing usable without the passphrase, and there is no recovery if you forget it.
- **Git:** the companion stores no secrets. Tokens reach git in memory through `GIT_ASKPASS`, never through argv, URLs, or git config. Hooks are disabled, and submodules and LFS are skipped.
- **Remote models:** code goes to a remote model only after per-repository consent, and the companion refuses remote runs without that flag. There is never a silent fallback to another provider or model.
- **Model output:** it is schema-validated, and every piece of evidence must fall inside the exact lines Tracely sent.
- **Secrets in code:** lines that look like keys or tokens are redacted before anything reaches a model, secret files are skipped, and the count is shown in provenance.
- **Semgrep:** only the repository's own rules, with `--metrics=off`. Tracely never downloads rules.
- **Dependency check:** off unless you tick it for a scan. It sends package names, versions, and ecosystems to OSV.dev (or govulncheck's and osv-scanner's own databases), never code, and is blocked in local-only mode.
- **Hard-coded credentials:** reported only for known token formats, or credential-named variables holding a long mixed letter-and-digit value; names, headers, URLs, placeholders, comments, and test fixtures are ignored. Redaction before a model request stays deliberately broader.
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
