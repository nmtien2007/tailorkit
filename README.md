# Tailorkit

A tailor-made AI toolkit (agents, skills, commands) for your local project.

Tailorkit scans a project folder, asks a few questions about how your team works,
and produces a zip with a toolkit that matches the project's languages, structure
and conventions. It runs on your machine and is deterministic: generating a
toolkit makes no network or AI calls.

![Preview step: the generated files on the left, the reviewer agent on the right with its locked rules highlighted](docs/images/preview.png)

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
- **Codebase map:** a token-budgeted summary of hotspots, modules, entry points
  and dependency cycles, built with tree-sitter and networkx. For microservice repos it also lists
  services (docker-compose / Dockerfile) and message-queue flows (Kafka, RabbitMQ, NATS). Parsers are included
  for Python, JavaScript, TypeScript/TSX, Java, Go and C#. The zip also ships `.claude/tools/codemap/refresh.py`,
  a standalone script that rebuilds the map (`--check` only reports drift); CLAUDE.md / AGENTS.md tell the
  agent to run it after structural changes, so the map stays current without Tailorkit installed.
- **Explained plan:** every agent, skill and command comes with the reason it was
  chosen. An orchestrator can be added automatically, or forced on or off.
- **Zip export:** Tailorkit never writes the toolkit into your project. You review
  and extract it yourself.
- **Two targets:** Claude Code and Hermes. GitHub Copilot is not implemented yet.
- **Benchmark:** compare Claude with and without the toolkit on your own
  questions.

## Requirements

- Python 3.11 or newer
- [uv](https://docs.astral.sh/uv/) for the `make` targets (or use `pip`)
- Node.js 18 or newer, only if you want to change the web UI
- [Claude Code](https://claude.com/claude-code), only for running benchmarks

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

| Step | What you do |
|---|---|
| Project | Pick a local folder |
| Scan results | Check what was detected |
| Codebase map | Explore modules and dependencies |
| Team | Describe team size and how you work |
| Questions | Confirm conventions and architecture choices |
| Plan | Review which agents, skills and commands will be generated |
| Preview | Read the files, check issues and clashes |
| Export | Download the zip |

The **Benchmark** page is separate from these steps.

**Scan results:** correct anything that was detected wrongly.

![Scan results step showing the detected stack, commands, size and architecture hints](docs/images/scan-results.png)

**Codebase map:** see which files depend on each other.

![Codebase map step showing a dependency graph of the example project](docs/images/codebase-map.png)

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
| `--target` | `claude-code`, `hermes` (repeatable) | `claude-code` |
| `--team-size` | number | `3` |
| `--autonomy` | `ask`, `high` | `ask` |
| `--orchestrator` | `auto`, `on`, `off` | `auto` |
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

A Claude Code toolkit contains `CLAUDE.md` and `docs/ai/` at the project root;
everything else (agents, skills, rules, the manifest) is under `.claude/`. A Hermes toolkit creates no `.claude/`: it uses `AGENTS.md`, `.agents/skills/`,
`docs/ai/` and `.tailorkit/manifest.json`.

## Benchmark

The benchmark asks the same questions to plain Claude and to Claude with your
installed toolkit, each on a private copy of the project.

> **Note:** `bench run` calls the Claude API through Claude Code. It sends project
> content to the model and **costs money**. Start with `--dry-run`, and set a
> limit with `--cost-cap`.

```bash
tailorkit bench add <path> --prompt "Where are orders charged?" \
    --reference "In shop/payment.py"
tailorkit bench run <path> --dry-run
tailorkit bench run <path> --cost-cap 5
tailorkit bench report <path>
```

If `claude` is not on your `PATH`, pass `--claude-bin` or set
`TAILORKIT_CLAUDE_BIN`. Run `tailorkit bench --help` for importing, exporting and
listing questions.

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

MIT, see [LICENSE](LICENSE). Third-party software is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
