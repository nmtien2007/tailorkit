PORT ?= 8000
VENV := .venv
BIN  := $(VENV)/bin

.DEFAULT_GOAL := run
.PHONY: run install web web-dev check-node test lint map clean help
# The UI needs Node >= 18 (development only). Older npm empties web/node_modules and then crashes,
# so use the first Node that is new enough, whatever the default is. Override with NPM_BIN=/path/to/bin.
NPM_BIN ?= $(shell for n in $$(which -a node 2>/dev/null) /usr/bin/node; do d=$$(dirname $$n); [ -x $$d/npm ] && $$n -e 'process.exit(parseInt(process.versions.node)<18)' 2>/dev/null && echo $$d && break; done)
NPM = PATH="$(NPM_BIN):$$PATH" $(NPM_BIN)/npm

help: ## show targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | sed 's/:.*##/ -/'

$(BIN)/tailorkit: pyproject.toml
	@test -d $(VENV) || uv venv $(VENV)
	uv pip install --python $(BIN)/python -e '.[dev]' || uv pip install --python $(BIN)/python -e .

install: $(BIN)/tailorkit ## create venv and install deps
	@echo "dependencies are up to date"

run: install ## start the server (make run PORT=9000)
	@echo "http://127.0.0.1:$(PORT)"
	$(BIN)/tailorkit serve --port $(PORT)

check-node:
	@test -n "$(NPM_BIN)" || { echo "The UI needs Node >= 18 with npm (default node: $$(node -v 2>/dev/null || echo none))"; exit 1; }

# installs when the lockfile changed or an earlier install was left incomplete
web/node_modules/vite/package.json: web/package-lock.json
	cd web && $(NPM) ci && touch node_modules/vite/package.json

web: check-node web/node_modules/vite/package.json ## build the UI into src/tailorkit/webui
	cd web && $(NPM) run build

web-dev: check-node web/node_modules/vite/package.json ## UI dev server with hot reload (needs `make run` in another terminal)
	cd web && $(NPM) run dev

test: install ## run tests
	$(BIN)/python -m pytest -q

lint: install check-node web/node_modules/.bin/eslint ## run ruff and ESLint
	$(BIN)/ruff check src tests
	cd web && $(NPM) run lint

# like the vite target above, but for the linter
web/node_modules/.bin/eslint: web/package-lock.json
	cd web && $(NPM) ci && touch node_modules/.bin/eslint

map: install ## print codebase map (make map P=path)
	$(BIN)/tailorkit map $(or $(P),.)

clean: ## remove caches
	rm -rf .pytest_cache; find . -name __pycache__ -not -path './.venv/*' -prune -exec rm -rf {} +
