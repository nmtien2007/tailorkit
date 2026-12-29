---
id: doc/map-instructions
kind: doc
version: 1.2.0
slots: []
---
## Codebase map
Read `code_graph/codebase-map.md` before searching the code. It is a snapshot: after you add, delete, move or rename files, change imports, or rename functions or classes or change their parameters, run `[[ refresh_cmd ]]` (fast, offline, rewrites only the map). If it fails on a missing dependency, run `[[ install_cmd ]]` once. To see what imports a file and what it imports, run `[[ refresh_cmd ]] --related <file>` (writes nothing). Before planning a new feature, run `[[ refresh_cmd ]] --suggest "<words>" --like <similar existing thing>` (words and synonyms in the languages of the code and commit messages; `--like` is optional). It finds only part of the files: keep researching. Never edit the map by hand.
