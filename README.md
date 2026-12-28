# Tracely

Tracely is a Chrome side panel that traces a reported bug to the code and the user flow behind it. It uses your own model: a local Ollama model, or your own Anthropic, OpenAI, Gemini, Grok, or OpenAI-compatible key. Everything runs inside the extension: there is nothing else to install, on macOS, Windows, Linux, or ChromeOS.

> **Version 0.6.0.** Investigate a symptom, find risks in a diff, directory, or whole repo, a static code map with inferred flows (from the UI call into the backend route), test drafts, fix drafts, browser context (issue pages, localhost errors), and repository maintenance. There is no Tracely backend and no telemetry: everything runs in the extension.

## Requirements

- Chrome or a Chromium browser, version 120 or later
- One of:
  - [Ollama](https://ollama.com) running locally, for example after `ollama pull qwen2.5-coder`
  - an API key for a supported provider

## Setup from source

Needs Node 20 or later.

```bash
npm install
npm run build
```

1. Open `chrome://extensions`, turn on **Developer mode**, and click **Load unpacked**. Choose `extension/dist`.
2. Click the Tracely toolbar icon to open the side panel.

After changing code, run `npm run build` and then reload the extension.

Tracely 0.5 and earlier needed a separate companion program. It is no longer used: its history in `~/.tracely` is not carried over, and you can delete that folder.

## Using it

**Connect a repository**

Paste a Git URL, or choose a folder on your computer. Chrome asks for your permission the first time Tracely needs a site or a folder.
- With a Git URL, Tracely downloads one commit, without history, into the extension's own storage the first time you analyze. Repositories over 1 GB are refused: clone those yourself and choose the folder.
- Git URLs must be `https://`, `ssh://`, or `user@host:path`, with no password, `?query`, or `#fragment`. A browser can't use SSH, so those are read over `https://`, and a private repository needs a token.
- With **Choose folder…**, pick the repository's top folder, the one with `.git` in it. Your files are analyzed as they are, uncommitted changes included. After Chrome restarts it may ask you to allow the folder again.
- Tracely reads Git's files itself and never runs Git, so nothing in a repository's Git config, hooks, or filters can run. It can't read linked worktrees and submodules opened on their own, SHA-256 repositories, or the reftable format, and says so.
- If a GitHub, GitLab, or Bitbucket repository is open in your active tab, Tracely offers to connect it. This works once page detection is on.

**Settings (⚙ in the header)**

Settings apply to every repository.
- **Models & providers**
  - Add keys for Anthropic, OpenAI, Gemini, or Grok.
  - Point Tracely at Ollama or at an OpenAI-compatible server.
  - Pick one default model. Ollama cloud models (names ending `-cloud` or `:cloud`) run on Ollama's servers, so Tracely treats them as remote. Before sending code to any other Ollama model, Tracely asks Ollama whether it runs on another server; if it does (for example a renamed copy of a cloud model), or Ollama can't answer, nothing is sent. This check covers the Ollama provider, not an OpenAI-compatible endpoint that points at Ollama.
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
- **Editor:** VS Code, Cursor, or JetBrains. Chrome doesn't tell Tracely where a folder is on disk, so set the repository's path once under **Manage** on the Overview tab. Until then, evidence in a cloned repository opens on its Git host.

**Investigate**

1. Click **New analysis** and describe the symptom. You can optionally add a route, error text, or steps.
2. Pick a model. Local models keep code on this machine; Ollama cloud models don't.
3. If the symptom is only plain words, such as "checkout page is slow sometimes", with no identifier, route, quote, or error code, Tracely first asks the model to translate it into code terms and likely files. That request carries the symptom and the repository's file paths, never code. Tracely then also follows the mapped flows through the best matches, so the handler a word matched brings along the services it calls.
4. Files are also ranked by how well their function names and paths match the symptom's words: identifiers are split (`placeOrder` → place, order), words are lightly stemmed, and common bug-report words carry their usual code spellings (login → auth, session; payment → checkout, charge). This needs no model call. The index is saved with the code map, so it is used once the map has been built.
5. The first time you use a remote provider on a repository, Tracely asks you to confirm sending selected code to it. The panel shows how many tokens one request can carry, which is the model's context up to your per-request limit.
6. A running analysis can be cancelled from the progress view. Analyses on the same repository take turns, because they share its clone; a waiting one shows as queued. Refreshing, deepening, or deleting a repository is refused while an analysis is using it.

**Find risks**

In **New analysis → Find risks**, scan the changed files (the default), a directory, or the whole repo. Changed files is where a model review works best: in a folder it covers uncommitted changes, plus the commits since a branch you name; a clone needs a branch to compare against. A model review of a directory or whole repo still misses more than half of the known bugs it is tested on, so its results are shown as leads to check. Built-in rules run locally. An optional model review covers every non-test file in scope, one function at a time, in requests of at most 12k tokens of code so each function gets a close read (a remote provider gets four requests at a time; a local model one). Each function goes with the definitions of up to three functions it calls and up to two places that call it, marked as context, and the model is told to report a failure only if a caller shown (or an entry point) can actually trigger it. Module-level code is reviewed too, and generated files (a `Code generated … DO NOT EDIT`, `@generated`, or `<auto-generated>` header) are skipped. It starts with the riskiest files: rule hits, uncommitted and recently committed changes, files on a mapped flow, past fix commits and churn over the last 180 days (when the clone has history; fetch more on the repository card), branching, and how many other files use the file. In a changed-files scan, the functions that touch changed lines go first, and the model is told which lines changed. When every file has been read once, whatever is left of the time and token limits goes to a second reading, riskiest files first, in which the model runs each function on awkward inputs step by step; anything the first reading already reported is dropped. The review stops at your time or token limit, and the results say how many files the model reviewed and how many it read a second time. A request the provider times out on or rejects with a server error is retried with backoff; if it still fails, that batch is skipped, the scan continues, and the results say how many requests were skipped. Before you start, the estimate shows the file and line counts, plus the expected tokens and number of requests. When one problem is reported in several functions of a file, the scan shows it once with every location, and findings are ordered by severity, then confidence, then whether a second review confirmed them. Cancelling a scan keeps what the model review found so far, unchecked and at low confidence. The result says what it means: **nothing found** only when the model reviewed every file in scope, which still isn't proof there are no bugs; **partial** when it stopped early, with the riskiest files it never reached; **rules-only** when no model ran.

**Checks beside the bug review.** Under "Also check" in the scan form (each can be turned off):

- **Config and infrastructure:** Dockerfiles (runs as root, unpinned base image, secret in `ENV`/`ARG`, `curl | sh`), Kubernetes manifests (privileged containers, host network or PID, privilege escalation, no memory limit, no readiness probe, `:latest` images; Helm templates are skipped), and SQL migrations (`ADD COLUMN … NOT NULL` without a default, dropped or renamed columns, column type changes, index builds that block writes; down and rollback scripts are skipped).
- **Performance:** a rule finds database, cache, or HTTP calls made once per item inside a loop (N+1) in all supported languages, skipping small fixed loops, retry and paging loops, `Promise.all`, and batch APIs. The model review is also asked for N+1s, unbounded queries, and whole tables or files loaded into memory.
- **Test gaps:** how many source files in scope have a test pointing at them (by import or name; in Go, any test in the package), the riskiest ones without, and a "No test covers this file" mark on code findings.
- **Contracts:** HTTP calls in this repository's frontend code are compared with the routes of your other repositories in Tracely. A call that clearly targets one of them (by its first path segment) but matches no route, or no route with that method, is reported with the closest routes. Repositories without a code map yet are listed as not compared.
- **Dependencies (off by default):** known vulnerabilities in the versions your lockfiles pin (npm, Yarn, pnpm, Go, PyPI, Poetry, Pipfile, Cargo, RubyGems, Composer). They are looked up in the OSV.dev database. Whether your code calls the vulnerable function is not checked. Package names and versions (never code) go to OSV.dev, so this is off in local-only mode.

Every finding has a kind (bug, security, dependency, config and infra, performance, contract) you can filter by, and the scan summary says what each check looked at, so "nothing found" can't be mistaken for "not checked".

**Rescanning.** A finished scan has **Rescan** buttons that reopen the form with its scope and checks. With a model, Tracely remembers which files that model (and second-review model) reviewed, at which content, and what survived the second review. **Continue: review what's left** skips files reviewed before and unchanged since, shows their earlier findings again (marked "From an earlier review"), and spends the budget on the rest, so a repository too big for one scan is covered over several. **Rescan everything** reviews all of it again. The scan form shows how many files in scope are already reviewed. This works for whole-repository and directory scans; a changes scan always reviews its changes. A file counts as reviewed after its first reading, so continuing does not redo a second reading that ran out of budget; **Rescan everything** does. The record is per repository and model, is kept in the extension's storage, and is deleted with the repository.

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

A finding shows the existing tests linked to its files. **Draft a test** writes one that should fail until the bug is fixed and shows it in the panel. Nothing is written to disk. A browser extension can't run your project, so Tracely doesn't run tests: run them yourself to confirm a finding.

**Fix**

**Draft a fix** on a finding sends the cited functions to your model and shows a unified diff with a short explanation. The model only names the lines to replace; Tracely builds the diff itself and checks that it applies. A fix that adds syntax errors to a file is sent back to the model once and then refused (for the languages Tracely parses). A drafted fix has not been compiled or tested, so review it and run your tests before you commit. A fix that adds characters Unicode draws as nothing (zero-width characters, variation selectors, tag characters), bidirectional controls, line separators, or control characters is rejected, and any already in those lines are written out as `\u{...}` in the diff. Look-alike letters and unusual spaces are not detected. **Copy patch** or **Save as .patch** to use it anywhere. For a folder connection, or a clone with a linked working copy, **Apply to working copy** shows the folder and files first, then changes only the working tree; review it with `git diff`. A file with uncommitted changes, or one that differs from the analyzed version, is refused.

**Review**

- Findings show severity, confidence (at most medium, unless you attached runtime evidence that shows the failure or a second review agreed and found it reachable), the inferred flow, and the exact lines cited.
- Provenance shows the provider, the model, and roughly how many tokens were sent.
- Mark a finding correct, incorrect, or dismissed. Incorrect and dismissed findings stay hidden on later runs, for good: the dismissal is kept per repository, not only in the run it was made on.
- **Model quality** (Overview tab) shows, per model and for the built-in rules, how many findings you judged and how many were incorrect (with your reasons), the rate over the last 30 days, how the second review's confirmed and disputed calls held up, and roughly how many input tokens each useful finding cost. Dismissed (won't fix) doesn't count against a model. Verdicts are kept separately, so they outlive pruned runs.
- Each repository keeps its newest 50 runs, and none older than 180 days. Runs still in progress and the code map's static run are never removed.
- Later runs mark findings new or persisting, list the ones resolved, and flag outdated line references.
- **Open in editor** uses VS Code, Cursor, or JetBrains.

**Share**

- **Export** a whole run as Markdown or JSON from the findings header. Evidence links point at the analyzed commit on GitHub, GitLab, or Bitbucket.
- On a finding, **Copy as Markdown** or **Copy for Jira** (wiki markup).
- **Open GitHub issue** or **Open GitLab issue** opens the host's new-issue page, prefilled. Nothing is posted until you submit it there.
- **Create Jira issue** creates one issue in the project you choose, once Jira is connected. Tracely remembers the project key and issue type.

## Releasing

`npm run package:extension` builds the Chrome Web Store zip. See `docs/release.md`.

## Development

```bash
npm test               # all workspaces
npm run typecheck
npm run lint           # ESLint with typescript-eslint
npm run check          # typecheck + lint + test
TRACELY_LIVE_OLLAMA=qwen2.5-coder:latest npm test -w @tracely/engine -- test/live-ollama
```

CI (`.github/workflows/ci.yml`) runs typecheck, lint, tests on Node 20 and 22, and the build on every push and pull request, plus weekly. It also runs `npm audit --omit=dev --audit-level=high` and a gitleaks scan of the full history (`.gitleaks.toml` allowlists the fake tokens in redaction tests and the manifest's public key).

| Path | What it is |
|---|---|
| `shared/` | zod contracts for every message between the panel and the engine, plus the provider types |
| `engine/` | The analysis engine, with no browser or Node code in it: reading Git (`git/`), clones and folders (`repo/`), provider adapters (`providers/`), investigation (`investigate/`), the static code map (`analysis/`), scans (`scan/`), fixes (`fix/`), and run storage (`store/`). Files are reached through `platform/` |
| `extension/src/engine/` | Runs the engine in a Web Worker of an offscreen page, on the extension's own storage and the folders you picked |
| `extension/src/background/` | Starts and watches the engine; credential vault and router, the only place secrets are decrypted |
| `extension/src/panel/` | Preact side panel, in the Quiet slate theme, light and dark |
| `extension/src/recorder/` | The opt-in localhost recorder, which runs in the page |

## Measuring quality

`npm run eval:real [-- --model <name>] [repo ...]` runs the engine against 15 public repositories in Python, JavaScript, TypeScript, Go, Java, Ruby, and PHP (`eval/cases.json`). Twelve cases are real bugs: each repository is pinned to the commit just before an upstream fix, and the labeled lines are exactly the lines that fix changed. The report shows whether each investigation reached the right code and pinpointed the fixed lines, whether the scan found the known bug (recall), and how many known-wrong findings it showed. A finding counts as a hit when it mentions the bug (keyword groups per case) and lands in the same function as the fix (for functions of 60 lines or fewer; `npm run eval:ranges` records the ranges) or near the fixed lines. Findings that aren't the known bug are checked against `labels.extra`: other bugs I verified by hand in the pinned code, by running it where possible, with a note on how each was checked. That makes a precision number possible. `npm run eval:judged [-- --model <name>] [--why] [--dump file]` replays the second review on every scan finding you have judged useful or incorrect, and reports how many real bugs and false alarms a scan would show; it is how second-review changes are measured on your own code. `npm run eval:rank` needs no key and spends nothing: it reports where each known bug's file lands in a scan's review order with and without the defect-risk signals, which is what decides what gets reviewed when a scan hits its time or token limit. `--diff` runs a different benchmark: each known bug's fix is undone as an uncommitted change on top of the fixed commit, and a changed-files scan reviews just that change, like a pull request that introduces the bug. `--cases eval/cases-heldout.json` runs ten more real bugs (Python, JavaScript, TypeScript, Go, Java, PHP) that no prompt was tuned on; quote those numbers, not the tuning set's, when you claim an improvement. `--repeat <n>` runs everything n times and prints the known bugs found per run and their mean. `--scan-only` skips the investigations and `--why` prints the second review's reason for every finding it did not confirm. Scan recall counts only findings the panel shows; known bugs raised but held back as unconfirmed are reported on their own line. The eval uses `OPENAI_API_KEY` from the environment or `.env`, defaults to gpt-5.6-luna, prints the tokens the provider billed and what they cost (prices per 1M tokens are in the case file), and saves results to `eval/results/` (git-ignored). Don't run it in CI.

How findings are checked:
- **No bug found:** if the model shows the code already handles the symptom, the result is a "no bug found" answer that cites the lines, not a finding.
- **Second review:** every model finding gets one. A separate request rereads the whole function around each citation, the definitions of functions it calls, and up to two places that call it, and answers: is this a defect, is the reported behavior intended or documented, can a triggering input actually arrive from the callers shown (or an entry point), and does the claim depend on code that isn't shown. It must also work out a concrete failing input itself: a finding it agrees with but cannot give an example for is held back as unconfirmed, not confirmed. A finding it cannot judge because a definition isn't shown is held back too, never dropped. In Settings → Analysis you can give it its own, stronger model; it reads only a few excerpts per finding, so this costs little. A scan hides the findings it could not confirm behind "N the second review couldn't confirm" (the JSON export keeps them). When the review decides a finding isn't a defect, or describes intended behavior, a scan drops it. An investigation keeps it, marked **Disputed** with the reviewer's reason, because the review sometimes rejects the real cause. Findings that need unseen code stay, marked unsure. Confirmed findings show "Checked twice".
- **Scans:** a directory or whole-repo scan hides what the second review could not confirm. A changed-files scan shows it, at low confidence and with the reviewer's reason: there are few such findings, and on the known bugs most of them were the bug.

`npm run eval:compare -- --models a,b [--mains x.js,y.js] [--repeat 3] [--diff] [--max-cost 5]` compares models or engine builds over repeated runs and reports means, findings shown, and cost. It spends real money: runs already started when the cost limit is reached still finish, so it can go somewhat over.

**Measured 2026-12-28**, on the ten held-out bugs, before and after three changes: the second reading, high reasoning effort on OpenAI reasoning models, and (for changed files) showing what the second review could not confirm. One run is not a measurement (the same build has found 2, 5, 4, 3 and 3 of 12), so these are means:

| Review | Model | Before | Now | Findings shown, all ten repositories | Model cost, all ten |
|---|---|---|---|---|---|
| Whole repository, 3 runs | gpt-5.6-luna | 1.3 of 10 | 4.3 of 10 | 89 → 217 | $0.37 → $2.10 |
| Changed files, 3 runs | gpt-5.6-luna | 4.0 of 10 | 7.3 of 10 | 19 → 49 | $0.07 → $0.30 |
| Changed files, 1 run | gpt-5.6-terra | 8 of 10 | 9 of 10 | 28 → 36 | $1.02 → $2.69 |

- **What the figures don't show.** Whole-repository scans still miss more than half of the bugs, so treat one as a list of leads, never as proof a repository is clean. The scans had 500k tokens and 15 minutes per repository; a smaller budget leaves less for the second reading. Every changed-files case contains a bug, so these runs do not measure how often a clean change gets a false alarm.
- **Most scan findings are minor.** Of 20 random findings from the new scan (known bugs left out), a blind check judged 5 worth fixing, 12 true but minor, and 3 wrong; for the old scan it was 2, 14 and 4. That check was done by a model, not a person.
- **A stronger model helps reviews of changes most.** gpt-5.6-terra cost 8 to 15 times as much as gpt-5.6-luna in these runs; the terra row is a single complete run.
- **Investigations** (measured 2026-12-26) reached the right code in 10 of 10 held-out bugs and pinpointed the fixed lines in 7 of 10 (gpt-4.1-mini) and 9 of 10 (a stronger model).
- **Tried and dropped.** Replacing the first prompt with a tracing one lowered recall on a small model; tracing works as an extra reading. Asking the second review to label findings as minor folded away 5% of them, including a known bug.

### Without a model: `npm run eval:static`

`npm run eval:static [-- <case> ...]` measures what Tracely finds by itself, with no model and no API key: routes and UI call to route links, contracts between a frontend and a separate backend, the Dockerfile, Kubernetes and SQL migration rules, N+1, the security rules, and lockfile parsing (never the vulnerability lookup). It clones 19 public repositories pinned to a commit (`eval/static-cases.json`), runs the engine with a rules-only scan, and scores against hand-checked labels, each with a note on what was read. It lists every finding that has no label, and saves `eval/results/static-<time>.json`. It is a report, not a gate, and never runs the cloned code.

Measured 2026-12-28, labels checked by hand:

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
| Security, all severities | 10 | 26 | 1 | 28% | 91% |
| Security, medium and up | 10 | 2 | 1 | 83% | 91% |
| Lockfile packages | 4927 | 0 | 0 | 100% | 100% |

The rules were fixed against these same repositories, so the figures show what now works on them, not how well Tracely does on code it has never met. The two contract pairs have no real mismatch, so only false alarms are measured there. Recall leaves out seven labelled problems the rules do not claim to find (a query built in one place and run in another, and N+1 hidden behind a method call). All but one of the security false positives come from one repository (umami), whose query builder splices column names and clauses into SQL. When only a column name, limit or ready-made clause from the caller is spliced in, and nothing in the function shows it was checked, the finding is low severity ("SQL column or limit comes from the caller unchecked"): 24 of the 26 are those. Names from a fixed table or checked against an allowlist, and values converted to numbers, are not reported. The rule reads one function at a time, so it can't see a check made by the caller.

## Security notes

- **Credentials:** keys and tokens are AES-GCM encrypted in `chrome.storage.local`. They are never synced and never shown in full.
  - By default the key is a non-extractable key in the extension's IndexedDB, with no passphrase: anyone with access to this browser profile could use the saved tokens.
  - With a passphrase (Settings → Security), the key is stored only wrapped by a PBKDF2-SHA-256 key (600,000 iterations). Unlocking keeps it in `chrome.storage.session`, in memory, until you lock or Chrome quits. A copy of the profile holds nothing usable without the passphrase, and there is no recovery if you forget it.
- **Git:** Tracely reads repositories with its own code and never starts Git or any other program. A token goes only over `https` and only to the host of the repository URL: if that server redirects to another host, Tracely stops. Submodules are not cloned and LFS files are not downloaded. Tracely reads a repository's files only when they really are inside it, so a symlinked file or folder can't point it elsewhere.
- **Site and folder access:** nothing is granted at install. Chrome asks before Tracely connects to a Git host, model provider, or Jira site, and before it reads a folder. Changing files is a separate question, asked only when you apply a fix. You can take any of it back in Chrome's settings for the extension.
- **Request headers:** Tracely removes the `Origin` header Chrome adds to its own requests, because Ollama, Jira, and some providers refuse requests that look like they come from a website. The rule covers only requests the extension itself makes.
- **Code in the package:** all of it, including the parser (WebAssembly). Nothing is downloaded and run. The extension's policy is `script-src 'self' 'wasm-unsafe-eval'`, where the second part allows only the bundled WebAssembly.
- **Data folder:** clones, runs, and drafts are in the extension's private storage, which other sites and extensions can't read. It is not encrypted, and removing the extension deletes it.
- **Redirects:** requests that carry a key, a token, or code to a model provider, Jira, a Git host's API, or OSV.dev don't follow redirects.
- **Remote models:** code goes to a remote model only after per-repository consent, and the engine refuses remote runs without that flag. There is never a silent fallback to another provider or model.
- **Model output:** it is schema-validated, and every piece of evidence must fall inside the exact lines Tracely sent.
- **Secrets in code:** before text is put in a model request, known token formats, private key blocks, URL passwords, and values assigned to credential-named variables are replaced, and the count is shown in provenance. This is pattern matching and will miss some secrets. Files that usually hold secrets (`.env*`, `*.pem`, `*.key`, SSH keys, `*credentials*.json`, `secrets.*`, `.npmrc`, `.netrc`, kubeconfig files, and similar) are never put in a model request, by investigations, scans, the second review, test drafts, or fix drafts; the built-in rules still check the source files among them on your machine. Quoted lines in results, exports, and issues are redacted the same way.
- **Dependency check:** off unless you tick it for a scan. It sends package names, versions, and ecosystems to OSV.dev, never code, and is blocked in local-only mode.
- **Hard-coded credentials:** reported only for known token formats, or credential-named variables holding a long mixed letter-and-digit value; names, headers, URLs, placeholders, comments, and test fixtures are ignored. Redaction before a model request stays deliberately broader.
- **Tests:** never run. Drafted tests are only shown.
- **Fixes:** drafting writes nothing to your repository. The draft (the patch, with its surrounding source lines unredacted) is kept in the extension's storage and deleted with its run or repository. **Apply to working copy** writes only the drafted files in your own folder or linked working copy, after you confirm: no commit, stage, stash or branch change, and never in Tracely's clone. The panel sends no patch text. After applying, the run records the folder, files and time. Downloading a `.patch` saves it wherever Chrome saves downloads.
- **Sharing:** GitHub and GitLab issues are only prefilled, never posted. A Jira issue is created only from an explicit click, with a token stored like the others.
- **No backend:** Tracely has no server and sends no telemetry.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Allow Tracely to connect to…" | Chrome needs your permission for that site or folder. Click **Allow access** |
| "Couldn't reach Ollama." | Start Ollama, and check its address in Settings → Models & providers |
| "The provider rejected the API key" | Replace the key in Settings → Models & providers |
| "The Git host needs a valid access token for this repository." | Replace the token in Settings → Git access (it needs read access to repository contents) |
| "Choose the repository's top folder" | Pick the folder that has `.git` directly in it |
| Anything else | At `chrome://extensions`, turn on **Developer mode**, open Tracely's `engine.html` view, and read the console (known token formats, bearer values, and URL passwords are replaced; other secrets may remain) |
