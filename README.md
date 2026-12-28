# Tracely

Tracely is a Chrome side panel that traces a reported bug to the code and the user flow behind it. It uses your own model: a local Ollama model, or your own Anthropic, OpenAI, Gemini, Grok, or OpenAI-compatible key. A small companion service does the repository and model work, and the extension is the interface.

> **Version 0.5.0.** Investigate a symptom, find risks in a diff, directory, or whole repo, a static code map with inferred flows (from the UI call into the backend route), test runs and drafts, fix drafts, browser context (issue pages, localhost errors), and repository maintenance. There is no Tracely backend and no telemetry: everything runs in the extension and the local companion.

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
- Git URLs must be `https://`, `ssh://`, or `user@host:path`, with no password, `?query`, or `#fragment`.
- Tracely refuses to run Git in a folder, linked working copy, or clone whose own Git config (`.git/config` or a worktree's config) has a setting that isn't on its list of harmless ones. The list covers what clones, worktrees, partial and sparse checkouts, common editor extensions, and `git lfs install --local` write, plus ordinary preferences. Everything else is refused, including filters and diff or merge drivers, `core.sshCommand`, `core.pager`, `core.editor`, hooks settings, credential helpers, proxy and certificate settings, `include` and `includeIf`, `url.*.insteadOf`, a `core.worktree` that makes Git work anywhere but that folder, values with line breaks or control characters, and settings Tracely doesn't know. The message names them. Remove them with `git config --local --unset <name>`, or move them to your global config.
- If a GitHub, GitLab, or Bitbucket repository is open in your active tab, Tracely offers to connect it. This works once page detection is on.

**Settings (⚙ in the header)**

Settings apply to every repository.
- **Models & providers**
  - Add keys for Anthropic, OpenAI, Gemini, or Grok.
  - Point Tracely at Ollama or at an OpenAI-compatible server.
  - Pick one default model. Ollama cloud models (names ending `-cloud` or `:cloud`) run on Ollama's servers, so Tracely treats them as remote. Before sending code to any other Ollama model, the companion asks Ollama whether it runs on another server; if it does (for example a renamed copy of a cloud model), or Ollama can't answer, nothing is sent. This check covers the Ollama provider, not an OpenAI-compatible endpoint that points at Ollama.
  - Changing an OpenAI-compatible base URL to a different origin removes the saved key; add it again for the new server.
- **Git & Jira access:** add one GitHub token, one GitLab token (gitlab.com or self-managed), and one Bitbucket Cloud access token (repository, project, or workspace). Each is checked against its host and shows the account it belongs to. Tracely uses the matching token for a repository's host automatically. You can also turn on repository-page detection here.
  - **Local-only mode** blocks every remote provider and Ollama cloud model. **Allowed providers** turns individual providers off entirely.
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
2. Pick a model. Local models keep code on this machine; Ollama cloud models don't.
3. If the symptom is only plain words, such as "checkout page is slow sometimes", with no identifier, route, quote, or error code, Tracely first asks the model to translate it into code terms and likely files. That request carries the symptom and the repository's file paths, never code. Tracely then also follows the mapped flows through the best matches, so the handler a word matched brings along the services it calls.
4. Files are also ranked by how well their function names and paths match the symptom's words: identifiers are split (`placeOrder` → place, order), words are lightly stemmed, and common bug-report words carry their usual code spellings (login → auth, session; payment → checkout, charge). This needs no model call. The index is saved with the code map, so it is used once the map has been built.
5. The first time you use a remote provider on a repository, Tracely asks you to confirm sending selected code to it. The panel shows how many tokens one request can carry, which is the model's context up to your per-request limit.
6. A running analysis can be cancelled from the progress view. Analyses on the same repository take turns, because they share its clone; a waiting one shows as queued. Refreshing, deepening, or deleting a repository is refused while an analysis is using it.

**Find risks**

In **New analysis → Find risks**, scan the changed files (the default), a directory, or the whole repo. Changed files is where a model review works best: in a folder it covers uncommitted changes, plus the commits since a branch you name; a clone needs a branch to compare against. A model review of a directory or whole repo rarely finds one specific bug, so its results are shown as leads to check. Built-in rules run locally, and Semgrep runs too if the repository ships its own rules. An optional model review covers every non-test file in scope, one function at a time, in requests of at most 12k tokens of code so each function gets a close read (a remote provider gets four requests at a time; a local model one). Each function goes with the definitions of up to three functions it calls and up to two places that call it, marked as context, and the model is told to report a failure only if a caller shown (or an entry point) can actually trigger it. Module-level code is reviewed too, and generated files (a `Code generated … DO NOT EDIT`, `@generated`, or `<auto-generated>` header) are skipped. It starts with the riskiest files: rule hits, uncommitted and recently committed changes, files on a mapped flow, past fix commits and churn over the last 180 days (when the clone has history; fetch more on the repository card), branching, and how many other files use the file. In a changed-files scan, the functions that touch changed lines go first, and the model is told which lines changed. It stops at your time or token limit, and the results say how many files the model actually reviewed. A request the provider times out on or rejects with a server error is retried with backoff; if it still fails, that batch is skipped, the scan continues, and the results say how many requests were skipped. Before you start, the estimate shows the file and line counts, plus the expected tokens and number of requests. When one problem is reported in several functions of a file, the scan shows it once with every location, and findings are ordered by severity, then confidence, then whether a second review confirmed them. Cancelling a scan keeps what the model review found so far, unchecked and at low confidence. The result says what it means: **nothing found** only when the model reviewed every file in scope, which still isn't proof there are no bugs; **partial** when it stopped early, with the riskiest files it never reached; **rules-only** when no model ran.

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

A finding can show the linked tests. **Run tests** asks first, then runs the detected command (vitest, jest, mocha, pytest, go test, Maven or Gradle, RSpec, dotnet test, PHPUnit, cargo test, or CTest for CMake projects with a `build/` directory) without a shell (except Windows `.cmd` tools, see Security notes), and stops it after 5 minutes. API keys, tokens, and cloud credentials are removed from the test's environment. On macOS, and on Linux with bubblewrap installed, the test also runs in an OS sandbox with the network off unless you tick **Allow network access** for that run; the confirmation says which applies (see Security notes). A failing linked test raises confidence to high. **Draft a test** shows a test in the panel, and nothing is written to disk.

**Fix**

**Draft a fix** on a finding sends the cited functions to your model and shows a unified diff with a short explanation. The model only names the lines to replace; Tracely builds the diff itself and checks that it applies. A fix that adds syntax errors to a file is sent back to the model once and then refused (for the languages Tracely parses). Nothing checks that it compiles or is right: in trials one fix used a constant that doesn't exist, so review it and run the tests. A fix that adds characters Unicode draws as nothing (zero-width characters, variation selectors, tag characters), bidirectional controls, line separators, or control characters is rejected, and any already in those lines are written out as `\u{...}` in the diff. Look-alike letters and unusual spaces are not detected. **Copy patch** or **Save as .patch** to use it anywhere. For a folder connection, or a clone with a linked working copy, **Apply to working copy** shows the folder and files first, then changes only the working tree; review it with `git diff`. A file with uncommitted changes, or one that differs from the analyzed version, is refused. The fix is not tested: run your tests afterwards.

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

`npm run eval:real [-- --model <name>] [repo ...]` runs the built companion against 15 public repositories in Python, JavaScript, TypeScript, Go, Java, Ruby, and PHP (`eval/cases.json`). Twelve cases are real bugs: each repository is pinned to the commit just before an upstream fix, and the labeled lines are exactly the lines that fix changed. The report shows whether each investigation reached the right code and pinpointed the fixed lines, whether the scan found the known bug (recall), and how many known-wrong findings it showed. A finding counts as a hit when it mentions the bug (keyword groups per case) and lands in the same function as the fix (for functions of 60 lines or fewer; `npm run eval:ranges` records the ranges) or near the fixed lines. Findings that aren't the known bug are checked against `labels.extra`: other bugs I verified by hand in the pinned code, by running it where possible, with a note on how each was checked. That makes a precision number possible. `npm run eval:judged [-- --model <name>] [--why] [--dump file]` replays the second review on every scan finding you have judged useful or incorrect, and reports how many real bugs and false alarms a scan would show; it is how second-review changes are measured on your own code. `npm run eval:rank` needs no key and spends nothing: it reports where each known bug's file lands in a scan's review order with and without the defect-risk signals, which is what decides what gets reviewed when a scan hits its time or token limit. `--diff` runs a different benchmark: each known bug's fix is undone as an uncommitted change on top of the fixed commit, and a changed-files scan reviews just that change, like a pull request that introduces the bug. `--cases eval/cases-heldout.json` runs ten more real bugs (Python, JavaScript, TypeScript, Go, Java, PHP) that no prompt was tuned on; quote those numbers, not the tuning set's, when you claim an improvement. `--repeat <n>` runs everything n times and prints the known bugs found per run and their mean. `--scan-only` skips the investigations and `--why` prints the second review's reason for every finding it did not confirm. Scan recall counts only findings the panel shows; known bugs raised but held back as unconfirmed are reported on their own line. The eval uses `OPENAI_API_KEY` from the environment or `.env`, defaults to gpt-5.6-luna, prints the tokens the provider billed and what they cost (prices per 1M tokens are in the case file), and saves results to `eval/results/` (git-ignored). Don't run it in CI.

How findings are checked:
- **No bug found:** if the model shows the code already handles the symptom, the result is a "no bug found" answer that cites the lines, not a finding.
- **Second review:** every model finding gets one. A separate request rereads the whole function around each citation, the definitions of functions it calls, and up to two places that call it, and answers: is this a defect, is the reported behavior intended or documented, can a triggering input actually arrive from the callers shown (or an entry point), and does the claim depend on code that isn't shown. It must also work out a concrete failing input itself: a finding it agrees with but cannot give an example for is held back as unconfirmed, not confirmed. A finding it cannot judge because a definition isn't shown is held back too, never dropped. In Settings → Analysis you can give it its own, stronger model; it reads only a few excerpts per finding, so this costs little. A scan hides the findings it could not confirm behind "N the second review couldn't confirm" (the JSON export keeps them). When the review decides a finding isn't a defect, or describes intended behavior, a scan drops it. An investigation keeps it, marked **Disputed** with the reviewer's reason, because the review sometimes rejects the real cause. Findings that need unseen code stay, marked unsure. Confirmed findings show "Checked twice".
- **Scans:** unconfirmed scan findings stay at low confidence.

**Measured 2026-12-26.** One run is not a measurement: on the 12 diff reviews the same build found the known bug in 2, 5, 4, 3 and 3 of 12 with gpt-4.1-mini, so use `--repeat` and compare means. On the ten held-out bugs, investigations reached the right code in 10 of 10 and pinpointed the fixed lines in 7 of 10 (gpt-4.1-mini) and 9 of 10 (a stronger model). Whole-repository scans found the held-out bug in 0 of 10 and 1 of 10: a scan with no symptom to aim at rarely finds one specific subtle bug, so treat a scan as a list of leads, never as proof a repository is clean of bugs. A scan prompt that made the model trace inputs through every function was tried and removed: it lowered diff-review recall on the smaller model (0, 2, 1 of 12) without raising it on the stronger one.

### Without a model: `npm run eval:static`

`npm run eval:static [-- <case> ...]` measures what Tracely finds by itself, with no model and no API key: routes and UI call to route links, contracts between a frontend and a separate backend, the Dockerfile, Kubernetes and SQL migration rules, N+1, the security rules, and lockfile parsing (never the vulnerability lookup). It clones 19 public repositories pinned to a commit (`eval/static-cases.json`), runs the built companion with a rules-only scan, and scores against hand-checked labels, each with a note on what was read. It lists every finding that has no label, and saves `eval/results/static-<time>.json`. It is a report, not a gate, and never runs the cloned code.

Measured 2026-12-26, labels checked by hand:

| Check | Correct | False positives | Missed | Precision | Recall |
|---|---|---|---|---|---|
| Routes (8 repositories, 8 frameworks) | 131 | 0 | 0 | 100% | 100% |
| UI call to route links | 34 | 0 | 0 | 100% | 100% |
| Frontend calls read (contracts) | 34 | 0 | 2 | 100% | 94% |
| Contract mismatches | 0 | 0 | 0 | not measured | not measured |
| Dockerfile | 25 | 1 | 0 | 96% | 100% |
| Kubernetes | 34 | 0 | 0 | 100% | 100% |
| SQL migrations | 64 | 1 | 2 | 98% | 97% |
| N+1 | 17 | 0 | 2 | 100% | 89% |
| Security | 10 | 32 | 1 | 24% | 91% |
| Lockfile packages | 4927 | 0 | 0 | 100% | 100% |

The rules were fixed against these same repositories, so the figures show what now works on them, not how well Tracely does on code it has never met. The two contract pairs have no real mismatch, so only false alarms are measured there. Recall leaves out seven labelled problems the rules do not claim to find (a query built in one place and run in another, and N+1 hidden behind a method call). All but one of the security false positives come from one repository (umami), whose query builder splices allowlisted column names and number-checked limits into SQL; the rule cannot tell those from user input.

## Security notes

- **Credentials:** keys and tokens are AES-GCM encrypted in `chrome.storage.local`. They are never synced and never shown in full.
  - By default the key is a non-extractable key in the extension's IndexedDB, with no passphrase: anyone with access to this browser profile could use the saved tokens.
  - With a passphrase (Settings → Security), the key is stored only wrapped by a PBKDF2-SHA-256 key (600,000 iterations). Unlocking keeps it in `chrome.storage.session`, in memory, until you lock or Chrome quits. A copy of the profile holds nothing usable without the passphrase, and there is no recovery if you forget it.
- **Git:** the companion saves no tokens. A token reaches git through `GIT_ASKPASS` and the environment of that git process, never through argv, URLs, or git config, and only for `https`. The askpass script answers only when git asks about the host of the repository URL, so a redirect or a changed remote gets nothing. Every git command runs with hooks, `core.fsmonitor`, and the `ext::` transport off, with external diff and textconv programs off, and without looking into submodules. A repository whose own config has a setting Tracely doesn't accept is refused (see Connect a repository). Your global and system Git config still apply, including your proxies, filters such as git-lfs, and, when Tracely has no token for a host, your credential helpers and SSH keys. Commands other than clone, fetch, and ls-remote are given no network transport, so a partial (blob-filtered) clone never fetches from its promisor remote on its own; a comparison that needs objects it doesn't have fails until you fetch them. Partial-clone and `lfs.url` settings are accepted for that reason: Tracely runs no command that would use them to reach the network. Submodules are not cloned and LFS files are not downloaded. Tracely reads a repository's files only when they really are inside it, so a symlinked file or folder can't point it elsewhere.
- **Other programs:** git, Semgrep, hadolint, osv-scanner, and govulncheck get a short list of environment variables (paths, user and locale, temp folders, proxy and certificate settings, git config locations, and for scanners toolchain and Go module settings), not the companion's environment. Only git also gets your SSH agent and `GIT_SSH` settings. Proxy and Go proxy addresses are passed as they are, including any password in them. These programs are looked up only in absolute `PATH` entries. The Windows lookup has not been tested on Windows.
- **Data folder:** `~/.tracely` and the folders directly inside it are set to owner-only (0700) when the companion starts.
- **Redirects:** requests that carry a key, a token, or code to a model provider, Jira, a Git host's API, or OSV.dev don't follow redirects.
- **Remote models:** code goes to a remote model only after per-repository consent, and the companion refuses remote runs without that flag. There is never a silent fallback to another provider or model.
- **Model output:** it is schema-validated, and every piece of evidence must fall inside the exact lines Tracely sent.
- **Secrets in code:** before text is put in a model request, known token formats, private key blocks, URL passwords, and values assigned to credential-named variables are replaced, and the count is shown in provenance. This is pattern matching and will miss some secrets. Files that usually hold secrets (`.env*`, `*.pem`, `*.key`, SSH keys, `*credentials*.json`, `secrets.*`, `.npmrc`, `.netrc`, kubeconfig files, and similar) are never put in a model request, by investigations, scans, the second review, test drafts, or fix drafts; the built-in rules still check the source files among them on your machine. Quoted lines in results, exports, and issues are redacted the same way.
- **Semgrep:** only the repository's own rules, with `--metrics=off`. Tracely never downloads rules.
- **Dependency check:** off unless you tick it for a scan. It sends package names, versions, and ecosystems to OSV.dev (or govulncheck's and osv-scanner's own databases), never code, and is blocked in local-only mode.
- **Hard-coded credentials:** reported only for known token formats, or credential-named variables holding a long mixed letter-and-digit value; names, headers, URLs, placeholders, comments, and test fixtures are ignored. Redaction before a model request stays deliberately broader.
- **Tests:** they run only after you confirm, never through a shell (on Windows, `.cmd` tools such as `npx` go through `cmd.exe` only when no argument contains shell syntax), and their output is redacted. Only toolchain variables such as `PATH`, `HOME`, and `JAVA_HOME` are passed on, so the test can't read your API keys or tokens from the environment. Each run gets its own temp folder (mode 0700), removed afterwards.
  - A repository whose Git config Tracely doesn't accept can't run tests either.
  - **Sandbox:** macOS uses `sandbox-exec`, Linux uses `bwrap` when it is on `PATH`. **Windows, and Linux without bubblewrap, have no sandbox:** the test runs with your user's permissions. A sandboxed run is never retried outside it.
  - **Writes** are allowed only in the repository checkout and the run's temp folder. The checkout's git directories (`.git`, and for a worktree the directories it points to) are read-only. A test can change any other file in the checkout, which for a folder connection is your own.
  - **Nested Git settings** (submodules, vendored repositories): on macOS a test can't create or change anything under a `.git` path in the checkout. It can still move folders around, create a folder laid out like a bare repository, and on Linux create new `.git` entries. So after a sandboxed run, Tracely compares the content of every nested `.git` (config, hooks, `info`) and of every bare-repository layout with what it was before. New or changed ones are renamed with a `.blocked-by-tracely-<random>` suffix (for a bare layout, its `HEAD` file) and listed in the output; rename them back after checking. This also catches a test's own honest fixtures, such as one that runs `git init` inside the checkout. A folder the test made unreadable, or anything that can't be renamed, turns the result into an error. Not covered: files a nested config points to elsewhere (an included file, a `core.hooksPath` folder), and changes made by a process the test leaves running.
  - **Caches** in your home folder are read-only. npm, pip, and Go build caches go to the run's temp folder, so Go compiles from scratch each run. Tools that must write to another cache, such as Gradle, may fail in the sandbox.
  - **Reads** in your home folder are denied except for the checkout, its git directories, toolchain folders (such as `~/.nvm`, `~/.npm`, `~/.cache`, `~/.pyenv`, `~/.cargo`, `~/.rustup`, `~/go`, `~/.m2`, `~/.gradle`, `~/.local/bin`, `~/Library/Python`), folders on your `PATH`, and folders named by toolchain variables such as `GOPATH` or `VIRTUAL_ENV`. Credential files inside those (`~/.m2/settings.xml`, `~/.gradle/gradle.properties`, Cargo, RubyGems, Composer, NuGet, and Hugging Face credentials) stay denied, as do `~/.ssh`, `~/.aws`, and similar. Anything else under an allowed folder is readable.
  - **Outside your home folder, files stay readable**, including the shared temp folders on macOS, other volumes, and repositories kept there.
  - **Unix sockets** on macOS can be used only inside the checkout and the run's temp folder; with network access allowed, the system's name-lookup socket (mDNSResponder) can be used too. Linux gets an empty `/run`, `/tmp`, and `/var/tmp` (only resolver files, with the network on, and `/run/current-system` are put back); with network access allowed, abstract sockets, and sockets in other places on the machine, can be reachable.
  - The network is off unless you allow it for that run. On macOS this includes `localhost`, so tests that start a local server (for example with supertest) need it allowed; Linux gives the test a private loopback instead. Allowing the network also allows services listening on your machine.
  - On macOS a test can't write your preferences or send signals to processes outside its sandbox. Tools that ask macOS for its own temp folder instead of using `TMPDIR` (such as `mktemp` with no template) fail.
  - The sandbox limits damage; it is not a virtual machine. On macOS, the rules against starting processes outside the sandbox (`open`, Apple events, `launchctl`, the Keychain service) have not been tested, and the current Linux mounts have not been run on Linux.
- **Fixes:** drafting writes nothing to your repository. The companion saves the draft (the patch, with its surrounding source lines unredacted) under `~/.tracely/fixes/` with mode 0600, and deletes it with its run or repository; it uses a private temp folder while building and checking the patch. **Apply to working copy** writes only the drafted files in your own folder or linked working copy, after you confirm, with `git apply`: no commit, stage, stash or branch change, and never in Tracely's clone. The panel sends no patch text. After applying, the run records the folder, files and time. Downloading a `.patch` saves it wherever Chrome saves downloads.
- **Sharing:** GitHub and GitLab issues are only prefilled, never posted. A Jira issue is created only from an explicit click, with a token stored like the others.
- **No backend:** Tracely has no server and sends no telemetry.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Install Tracely Service" | Run `npm run build && npm run install-host`, then reload the extension |
| "Update Tracely" | The extension and the service versions differ. Rebuild both and reload |
| "The provider rejected the API key" | Replace the key in Settings → Models & providers |
| "The Git host needs a valid access token for this repository." | Replace the token in Settings → Git access (it needs read access to repository contents) |
| Anything else | Check `~/.tracely/logs/companion.log` (known token formats, bearer values, and URL passwords are replaced; other secrets may remain) |
