# Tailorkit

A tailor-made AI toolkit (agents, skills, commands) for your local project.

Tailorkit scans a project folder, asks a few questions about how your team works,
and produces a zip with a starting toolkit built from the project's languages, commands,
test layout and structure. It is a skeleton for you to complete: what cannot be read from the code is left
blank or marked as a suggested default. It runs on your machine and is deterministic: generating a
toolkit makes no network or AI calls.

![Tour: scan results, dependency graph, call graph, flow editor, simulation, preview and benchmark results](docs/images/tour.gif)

Everything shown in this README comes from one real run on a small FastAPI OpenID Connect provider
(31 files, Python), including a [benchmark](#results-on-a-real-project) with mixed results.

## How it works

```mermaid
flowchart LR
    A[Your project] -->|read only| B[Scan]
    B --> C[Questions about<br>your team]
    C --> D[Plan]
    D --> E[Preview]
    E --> F[Toolkit zip]
    F -->|you extract it| A
```

## Features

- **Read-only project scan:** languages, frameworks, commands, tests, CI,
  structure and existing AI configuration.
- **Keeps your own setup:** if the project already has agents, skills or commands, they are used as they
  are. You can edit and simulate them, and Tailorkit's items are only added when you switch them on.
- **Codebase map:** a token-budgeted summary of hotspots, modules, entry points
  and dependency cycles, built with tree-sitter and networkx. For microservice repos it also lists
  services (docker-compose / Dockerfile) and message-queue flows (Kafka, RabbitMQ, NATS). Parsers are included
  for Python, JavaScript, TypeScript/TSX, Java, Go and C#. The map is written to `code_graph/codebase-map.md`.
  The zip also ships a script that re-scans your code and rebuilds the map without Tailorkit; see
  [Codebase Map](#codebase-map).
- **Graph explorer:** browse file dependencies, function calls and, when found, the links between services
  and message topics. Export the dependency and service views as SVG, and the map as JSON.
- **Explained plan:** every agent, skill and command comes with the reason it was
  chosen. You can edit items, add your own or switch them off. An orchestrator can be added
  automatically, or forced on or off.
- **Studio:** one screen with two modes. *Edit flow:* drag agents, skills and commands onto a canvas and draw who
  uses what; the arrows are written into the exported files and a guide ticks off the steps. *Simulate:* step through
  how a request would travel between them. It is derived from the configuration; no agent is run.
- **Upload:** add your own `.md` files, folders or `.zip`, or replace the whole set. They are exported as written,
  including the scripts of a skill folder.
- **Templates:** a library of ready-made workflows (code review, bug fix, microservice debug, security audit),
  agent and skill outlines, hooks and MCP servers. Save your own flows and items to reuse them in other projects.
- **Settings:** defaults for every project (models, benchmark limits, export rules, appearance), and where the local
  database is, with backup and cache clearing.
- **Projects:** the home screen lists every project you have added, with its versions and benchmark runs. Opening one does not scan it again; your answers,
  flow, uploaded files and codebase map are as you left them. Tailorkit says when the project has changed since the scan,
  and "Rescan" keeps your edits. "Start over" discards them.
- **Versions:** save a milestone with a note; exporting the draft saves one too, as does discarding or replacing your
  work. A version never changes: view it, export it again, or open it as the draft. Clashes with your project are judged
  at export time, so edits you made to it since are not overwritten.
- **Your data:** saved in `~/.local/share/tailorkit` (set `TAILORKIT_HOME` to move it), readable only by you. Deleting a
  project there never touches the project folder.
- **Hooks and MCP servers**: upload yours, write them, or take one from a small library copied from the Claude
  Code docs, with suggestions based on what is in your project; allow agents to use a server, and see both in
  the simulation. Keys are stored only as `${VARIABLE}` names. A `settings.json` or `.mcp.json` your project already has is
  never opened: the new one goes under `.claude/_merge/`. Uploaded ones start switched off, and benchmarks leave them out.
- **Hermes hooks and MCP servers:** each hook is written for one tool ("Runs on" in the hook form); MCP servers go to
  both. Hermes reads them only from `~/.hermes/config.yaml`, so its part is `docs/ai/hermes-config.yaml` (and scripts in
  `.agents/hooks/`) that you merge in by hand, as the install notes say. Not yet tried on a real Hermes install.
- **Zip export:** Tailorkit never writes the toolkit into your project. You review
  and extract it yourself.
- **Two targets:** Claude Code and Hermes. GitHub Copilot is not implemented yet.
- **Benchmark:** compare Claude with and without the toolkit on your own questions, from the web UI or the
  command line, with a cost cap.

## Requirements

- Python 3.11 or newer
- [uv](https://docs.astral.sh/uv/) for the `make` targets (or use `pip`)
- Node.js 18 or newer, only if you want to change the web UI
- [Claude Code](https://claude.com/claude-code), only for running benchmarks

The map re-scan script in a generated toolkit has its own libraries; see [Codebase Map](#codebase-map).

## Quick start

From the project root:

```bash
make run              # creates .venv, installs, serves http://127.0.0.1:8000
make run PORT=9000    # use another port
```

Without `make` or `uv`:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -e .
tailorkit serve       # http://127.0.0.1:8765
```

Open the address in a browser. To see a full run without pointing Tailorkit at
your own code, choose the bundled example project on the first screen.

## Using the web UI

Start on the home screen: add a project, or continue one. **Home**, **Templates** and **Settings** are shared by all
projects. Inside a project, the header has **Overview**, **Codebase Map**, **Agent Flow**, **Export**, **Versions**
and **Benchmark**; the first four hold the seven steps.

| Section | Step | What you do |
|---|---|---|
| Overview | Scan results | Check what was detected |
| Codebase Map | Codebase map | Turn the map on and explore the graph |
| Agent Flow | Team | Describe team size and how you work |
| Agent Flow | Questions | Confirm conventions and architecture choices |
| Agent Flow | Plan | Choose and edit agents, skills, commands, hooks and MCP servers; run the simulation |
| Export | Preview | Read the files, check issues and clashes |
| Export | Export | Download the zip |

When the project already has its own agents, skills or commands, the Team and Questions steps are skipped.

### 1. Scan

Give the project folder, or browse to it. Correct anything that was detected wrongly.

![Scan results: Python with FastAPI, SQLAlchemy and Alembic, detected commands, and the existing CLAUDE.md](docs/images/scan-results.png)

### 2. Map the codebase

See which files depend on each other, then open a file's call graph.

![Graph explorer with auth.py selected: its imports, metrics and functions](docs/images/codebase-map.png)

![Call graph of the login function, with complexity per function](docs/images/call-graph.png)

### 3. Shape the agent flow

Edit who uses what in the Studio, or start from a template.

![Studio, Edit flow: commands, agents, skills and a hook, connected by arrows](docs/images/studio.png)

Then play a command step by step. Below, `/implement` briefs the tester, the hook fires before it edits, and the
reviewer reports back. No agent is run: the steps are derived from the files.

![Simulation of the /implement command, 18 steps](docs/images/simulate.gif)

### 4. Preview and export

Read every file before you download the zip. Files that clash with yours are listed here.

![Preview: the generated files on the left, the explorer agent on the right](docs/images/preview.png)

### Home and templates

![Home screen with one project, its saved version and benchmark run](docs/images/home.png)

![Templates library](docs/images/templates.png)

## Command line

With the virtual environment active:

| Command | Description |
|---|---|
| `tailorkit scan <path>` | Print the scan result as JSON |
| `tailorkit map <path>` | Print the codebase map (`--budget`, `--json`, `--no-cache`) |
| `tailorkit plan <path>` | Show the planned toolkit and estimated tokens |
| `tailorkit build <path>` | Write the toolkit zip (`-o` sets the file name) |
| `tailorkit serve` | Start the web UI (`--port`, default 8765) |
| `tailorkit bench ...` | Manage and run benchmarks |

Options for `plan` and `build`:

| Option | Values | Default |
|---|---|---|
| `--target` | `claude-code`, `hermes` (repeatable) | the tools your project already has items for, else `claude-code` |
| `--team-size` | number | `3` |
| `--autonomy` | `ask`, `high` | `ask` |
| `--orchestrator` | `auto`, `on`, `off` | `auto` |
| `--codebase-map` | add the [codebase map](#codebase-map) and its re-scan script | off |
| `--confirm-detected` | treat detected architecture as confirmed | off |
| `--answer ID=VALUE` | answer a question (repeatable) | |

Example:

```bash
tailorkit build ~/code/my-app --team-size 5 -o my-toolkit.zip
```

## Installing the generated toolkit

1. Extract the zip into the root of your project.
2. If there is a `.claude/MERGE-REPORT.md`, the files under `.claude/_merge/` clash with files you
   already have. Compare them, merge by hand, then delete `.claude/_merge/`.
3. Review the files, then commit them.

A Claude Code toolkit contains `CLAUDE.md`, `docs/ai/` and (with a codebase map) `code_graph/` at the
project root; everything else (agents, skills, rules, the manifest) is under `.claude/`. A Hermes-only
toolkit creates no `.claude/`: it uses `AGENTS.md`, `.agents/skills/`, `docs/ai/`, `code_graph/`, `tools/`
and `.tailorkit/`, with `README-INSTALL.md`, `MERGE-REPORT.md` and `_merge/` at the root.

### If you already have a `CLAUDE.md`

A project with a `CLAUDE.md` or `AGENTS.md` but no agents, skills or commands of its own gets a full plan. Your context
file is kept word for word, and what it does not mention yet (commands, the codebase map, where `docs/ai/` is, the
safety rules) is appended between `<!-- tailorkit:start -->` and `<!-- tailorkit:end -->`. The result is under
`_merge/`, so you can read the diff before copying it over yours. Exporting again replaces that section. A file that
cannot be read, or that holds a secret or an absolute path of your machine, is not copied, and Preview says so.

### Projects with their own setup

These apply when the project has its own agents, skills or commands.

- Your unchanged files are not put in the zip. A file you edit in Tailorkit goes to `_merge/` as a copy
  with a diff.
- `CLAUDE.md`, `AGENTS.md` and Tailorkit's rules are not generated. Tailorkit's `docs/ai/` files are
  added only when you switch on one of its items.
- With a codebase map, you get your context file with a short map section appended (under `_merge/`), or a
  snippet to paste. `README-INSTALL.md` in the zip says which.

## Codebase Map

The codebase map, `code_graph/codebase-map.md`, is a short overview of your code that the agent reads
before searching. It is a snapshot, so it has to be rebuilt when the code changes. When the map is turned
on, the toolkit zip includes a script that re-scans the source code and rebuilds it. The script does not
need Tailorkit, works offline and, inside your project, writes only the map (its parse cache is kept in
`~/.cache/tailorkit/`).

| In the zip | Contents |
|---|---|
| `.claude/tools/codemap/refresh.py` | The re-scan script |
| `.claude/tools/codemap/requirements.txt` | The libraries it needs |
| `.claude/tools/codemap/tailorkit_map/` | The scanner code it runs |
| `.claude/settings.json` | Claude Code hooks that run the script without being asked |

The hooks rebuild the map when a session starts, before each of your prompts and after each of Claude's turns. They
need the libraries below; when they are missing, Claude Code shows that the map was not refreshed. If you already have
a `.claude/settings.json`, the new one is under `_merge/` and **nothing is automatic until you merge the hooks into yours**.
On Windows the hooks need Git Bash. Hermes has no project hooks: there the agent has to follow the instruction.

A Hermes-only toolkit puts these in `tools/codemap/` instead; change the paths below to match.

### Install the libraries

You need Python 3.11 or newer. Install the libraries once, from your project root, preferably in a
virtual environment:

```bash
pip install -r .claude/tools/codemap/requirements.txt
```

| Library | Used for |
|---|---|
| `tree-sitter` | Parsing source code |
| `tree-sitter-python`, `tree-sitter-javascript`, `tree-sitter-typescript`, `tree-sitter-java`, `tree-sitter-go`, `tree-sitter-c-sharp` | Grammars for each supported language |
| `networkx` | The dependency graph: hotspots and cycles |
| `pathspec` | Skipping files matched by ignore patterns |
| `PyYAML` | Reading docker-compose and other YAML configuration |

### Re-scan after changes

```bash
python .claude/tools/codemap/refresh.py           # rebuild the map if it is out of date
python .claude/tools/codemap/refresh.py --check   # only check; exit code 1 if out of date
python .claude/tools/codemap/refresh.py --related src/app.py   # what imports this file, what it imports, its tests
python .claude/tools/codemap/refresh.py --suggest "refund payment"   # files a new feature may touch (a starting point)
```

Run it after you add, delete, move or rename files, change imports, or rename functions or classes or change their parameters. `CLAUDE.md` / `AGENTS.md` tell the
agent to do the same. If your project already has its own `CLAUDE.md` or `AGENTS.md`, follow
`README-INSTALL.md` in the zip to add that instruction.

The map's header records the git commit it was built at. A new commit that leaves the rest of the map
unchanged does not count as out of date.

A newer toolkit zip does not include script files that already exist in your project. To upgrade the
script, delete the `codemap/` tool folder, then build and extract the toolkit again.

## Benchmark

The benchmark asks the same questions to plain Claude and to Claude with your toolkit, each on a private copy of the
project, with read-only tools. A judge model (or a keyword / exact match) grades each answer.

> **Note:** a run calls Claude through Claude Code. It sends project content to the model and **costs money** (on a
> Claude subscription it counts against your usage). Start with a dry run, and set a cost cap.

### In the web UI

Open **Benchmark** in a project: write or import questions, choose what to test, set the cost cap and start.

![Questions tab with six questions, split into train and test](docs/images/benchmark-questions.png)

What is compared depends on **What to test**:

| Choice | Toolkit side | Native side |
|---|---|---|
| Current Preview | The project plus the Preview files. Your `CLAUDE.md`, if you have one, is kept and extended | The project without an installed toolkit |
| Installed in project | The project as it is | The project without the files the toolkit's manifest lists |

If you merged the toolkit into your own `CLAUDE.md`, note that **Installed in project** removes the whole file from the
native side, your text included, which favours the toolkit.

### From the command line

The command line tests the installed toolkit.

```bash
tailorkit bench add <path> --prompt "Where are orders charged?" \
    --reference "In shop/payment.py"
tailorkit bench import <path> questions.csv     # or add many at once
tailorkit bench run <path> --dry-run
tailorkit bench run <path> --cost-cap 5
tailorkit bench report <path>
```

If `claude` is not on your `PATH`, pass `--claude-bin` or set `TAILORKIT_CLAUDE_BIN`. Run
`tailorkit bench --help` for exporting and listing questions.

### Results on a real project

Six questions about the OpenID Connect provider's behaviour (code reuse, client authentication, refresh tokens, adding
a scope), one repeat, Sonnet on both sides, Haiku as judge. The same questions were run twice:

1. **With a hand-written `CLAUDE.md`** on both sides. The toolkit side also had the exported files, with its new
   `CLAUDE.md` sections appended to that file. The web UI and command line have no option for this setup; the run used
   the benchmark's Python functions directly.
2. **Without any `CLAUDE.md`**: the bare project against the project with the toolkit installed, through
   `tailorkit bench run`.

Hooks were left out of both. The two runs cost $1.60.

| All 6 questions | With `CLAUDE.md`: native | + toolkit | Without: native | + toolkit |
|---|---|---|---|---|
| Correct | 6 of 6 | 5 of 6 | 3 of 6 | 5 of 6 |
| Tokens per question | 42,543 | 58,968 (+39%) | 43,594 | 55,170 (+27%) |
| Cost per question | $0.068 | $0.074 (+10%) | $0.053 | $0.069 (+31%) |
| Time per question | 9.3 s | 10.6 s (+14%) | 10.4 s | 11.3 s (+9%) |

Results with the hand-written `CLAUDE.md`, as the web UI shows them:

![Benchmark results for all six questions, with a hand-written CLAUDE.md](docs/images/benchmark-results.png)

**How to read this:**

- **A project that already has a good `CLAUDE.md`:** the toolkit did not help here. It only added context.
- **A project with nothing:** the toolkit side got two more answers right, but for a narrow reason. The questions do not
  say "in this project". On those two, plain Claude opened no file and answered from general OpenID Connect knowledge.
  The toolkit's context led it to read the code. A short `CLAUDE.md` or a more precise question might do the same; this
  was not tested.
- **The question missed by both toolkit runs** (which files to change for a new scope) named the three required files
  but also listed the demo seed data as required, which the reference answer calls optional.
- Six questions and one repeat are far too few to conclude anything (McNemar p = 1.0 and 0.5). Each report's headline
  says `PASS` because it looks only at the test split, here a single question.

#### Second question set: everyday development tasks

Six more questions, chosen to suit what the toolkit produces: what a change would affect, an overview of a module,
missing tests, a database migration, planning a feature and reviewing an endpoint. Run without `CLAUDE.md`, as in the
second run above.

| All 6 questions | Claude native | With toolkit |
|---|---|---|
| Correct | 5 of 6 | 6 of 6 |
| Tokens per question | 56,965 | 65,938 (+16%) |
| Cost per question | $0.091 | $0.093 (+2%) |
| Time per question | 16.9 s | 16.8 s (same) |

Treat this as a tie. The one answer marked wrong put the new tests in a separate file, where the reference answer names
the existing one; the plan itself was sound. These questions were also picked with the toolkit in mind.

**What the benchmark did not test:** in all three runs, no agent, skill or command was used. Claude answered by reading
and searching the code itself, so these numbers reflect the context files and the codebase map, not the agent flow.
The benchmark is read-only, so it cannot measure work such as implementing a feature or writing tests.
[Questions](examples/simple-oidc-questions-v2.csv) and [report](examples/simple-oidc-benchmark-report-tasks.md).

#### Files for the first two runs

The [questions](examples/simple-oidc-questions.csv) and both reports
([with](examples/simple-oidc-benchmark-report.md), [without `CLAUDE.md`](examples/simple-oidc-benchmark-report-without-claude-md.md))
are in the repository. Measure on your own project before you rely on the toolkit.

## Privacy and safety

- The web server listens on `127.0.0.1` only and rejects requests from other
  hosts and origins.
- Files that commonly hold secrets (`.env`, keys, credentials and similar) are
  excluded by name.
- Export is blocked if generated text looks like it contains a secret.
- Scanning and building do not modify your project. Benchmark question sets and
  run results are saved in its `.tailorkit/benchmark/` folder.

These checks are based on file names and common patterns, so review the zip before
you share or commit it.

## Development

```bash
make test       # run the test suite
make lint       # check Python (ruff) and the web UI (ESLint)
make web        # rebuild the UI into src/tailorkit/webui
make web-dev    # UI dev server on port 3000 (run `make run` in another terminal)
make map P=.    # print the codebase map of a folder
make clean      # remove caches
make help       # list targets
```

| Path | Contents |
|---|---|
| `src/tailorkit/` | Python package: scanner, codemap, planner, renderers, API, benchmark |
| `src/tailorkit/library/` | Templates for agents, skills, commands and questions |
| `web/` | React and TypeScript web UI |
| `tests/` | pytest tests |
| `examples/` | Example toolkit spec and manifest |
| `spec/` | Design documents (partly in Vietnamese) |

After changing dependencies in `web/`, update
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

MIT, see [LICENSE](LICENSE). Third-party software and the origins of the templates are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
