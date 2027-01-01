# Third-Party Notices

TailorKit is licensed under the MIT License (see `LICENSE`). This file covers the
third-party software it depends on and, for the web UI, redistributes. Each
component remains under its own license. Versions are those present when this
file was last updated (2026-12-26).

## Template origins

### Written for TailorKit (MIT)

| Templates | Location |
|---|---|
| Agents, skills, commands and shared core rules | `src/tailorkit/library/{agents,skills,commands,core}/` |
| Flow templates: Code Review, Bug Fix, Microservice Debug, Security Audit | `src/tailorkit/library/flows.yaml` |
| Architecture and language rule packs | `src/tailorkit/library/{arch,stacks}/` |
| Generated documents, Hermes files and wizard questions | `src/tailorkit/library/{docs,hermes}/`, `questions.yaml` |
| Blank outlines in the web UI editor | `web/src/components/templates.ts` |

The architecture packs apply widely known ideas (SOLID, Clean, Hexagonal, Layered and Domain-Driven Design) in
TailorKit's own wording.

### Projects studied for structure and conventions

The following were read for layout and conventions while designing the templates (see `spec/M0-RESEARCH.md`). No
template is copied from them:

- [VoltAgent/awesome-claude-code-subagents](https://github.com/VoltAgent/awesome-claude-code-subagents) (MIT)
- [wshobson/agents](https://github.com/wshobson/agents) (MIT; some external plugins may differ)
- [0xfurai/claude-code-subagents](https://github.com/0xfurai/claude-code-subagents) (MIT)
- [anthropics/skills](https://github.com/anthropics/skills) (license set per skill)
- [Claude Code documentation](https://code.claude.com/docs) (output file formats)

### Hook and MCP examples (`src/tailorkit/library/extensions.yaml`)

Each entry names its page in its `source` field. Names and descriptions are TailorKit's.

| Entries | Origin | Source |
|---|---|---|
| Claude Code hooks, including the `protect-files.sh` and `block-rm.sh` scripts | Copied from the Claude Code documentation by Anthropic | <https://code.claude.com/docs/en/hooks-guide>, <https://code.claude.com/docs/en/hooks> |
| GitHub, Sentry and Notion MCP servers | Configuration examples from the same documentation | <https://code.claude.com/docs/en/mcp> |
| Hermes hooks and their scripts | Written for TailorKit, following the format documented by Hermes | <https://hermesagent.com/docs/user-guide/features/hooks> |

The material copied from the Claude Code documentation is not covered by TailorKit's MIT license. Those pages state no
open-source license. The product names belong to their owners.

## Python runtime dependencies (installed, not bundled)

These are installed by your package manager, each with its own license text in
`*.dist-info`. The list includes transitive dependencies as resolved on Linux
with CPython 3.13; other platforms may add some (for example `colorama` on
Windows). Development-only tools (the `dev` extra) are not listed.

| Package | Version | License | Copyright |
|---|---|---|---|
| pathspec | 1.1.1 | **MPL-2.0** | pathspec contributors |
| PyYAML | 6.0.4 | MIT | 2017-2021 Ingy döt Net; 2006-2016 Kirill Simonov |
| Jinja2 | 3.1.6 | BSD-3-Clause | 2007 Pallets |
| MarkupSafe | 3.0.4 | BSD-3-Clause | 2010 Pallets |
| click | 8.5.1 | BSD-3-Clause | 2014 Pallets |
| SQLAlchemy | 2.1.10 | MIT | 2005-2026 SQLAlchemy authors and contributors |
| FastAPI | 0.166.0 | MIT | 2018 Sebastián Ramírez |
| Starlette | 1.10.0 | BSD-3-Clause | 2018 Encode OSS Ltd |
| uvicorn | 0.56.0 | BSD-3-Clause | 2017-present Encode OSS Ltd |
| pydantic | 2.14.4 | MIT | 2017-present Pydantic Services Inc. and contributors |
| pydantic-core | 2.50.5 | MIT | 2022 Samuel Colvin |
| anyio | 4.16.0 | MIT | 2018 Alex Grönholm |
| h11 | 0.16.0 | MIT | 2016 Nathaniel J. Smith and contributors |
| typing_extensions | 4.16.0 | PSF-2.0 | Python Software Foundation |
| networkx | 3.7 | BSD-3-Clause | 2004-2026 NetworkX Developers |
| tree-sitter | 0.27.0 | MIT | 2019 Max Brunsfeld, GitHub |
| tree-sitter-python | 0.25.0 | MIT | 2016 Max Brunsfeld |
| tree-sitter-javascript | 0.25.0 | MIT | 2014 Max Brunsfeld |
| tree-sitter-typescript | 0.23.2 | MIT | 2017 Max Brunsfeld |
| tree-sitter-java | 0.23.5 | MIT | 2017 Ayman Nadeem |
| tree-sitter-go | 0.25.0 | MIT | 2014 Max Brunsfeld |
| tree-sitter-c-sharp | 0.24.0 | MIT | 2014-2023 Max Brunsfeld, Damien Guard, Amaan Qureshi, and contributors |
| annotated-doc | 0.0.7 | MIT | 2025 Sebastián Ramírez |
| annotated-types | 0.8.0 | MIT | 2022 the contributors |
| typing-inspection | 0.4.5 | MIT | 2025-present Pydantic Services Inc. |
| idna | 3.21 | BSD-3-Clause | 2013-2026 Kim Davies and contributors |
| opentelemetry-api | 1.46.1 | Apache-2.0 | OpenTelemetry Authors |

### Note on pathspec (MPL-2.0)

pathspec is licensed under the Mozilla Public License 2.0. TailorKit uses it
unmodified as a library. MPL-2.0 is a file-level copyleft: it applies only to
pathspec's own source files, not to TailorKit. If you modify pathspec and
distribute it, you must make those modified files available under MPL-2.0.
Source: https://github.com/cpburnz/python-pathspec — License text:
https://www.mozilla.org/MPL/2.0/

## JavaScript libraries bundled in `src/tailorkit/webui/assets/`

The built UI contains code or CSS from the 40 packages below. Most of their
license headers do not survive minification, so the copyright notices and license
texts are reproduced here. The list was taken from the source map of the
production build. Regenerate it when `web/package-lock.json` changes.

| Package | Version | License | Copyright |
|---|---|---|---|
| @babel/runtime | 7.29.17 | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| @dagrejs/dagre | 1.1.8 | MIT | Copyright (c) 2012-2014 Chris Pettitt |
| @dagrejs/graphlib | 2.2.4 | MIT | Copyright (c) 2012-2014 Chris Pettitt |
| @floating-ui/core | 1.8.0 | MIT | Copyright (c) 2021-present Floating UI contributors |
| @floating-ui/dom | 1.8.0 | MIT | Copyright (c) 2021-present Floating UI contributors |
| @floating-ui/react | 0.26.28 | MIT | Copyright (c) 2021-present Floating UI contributors |
| @floating-ui/react-dom | 2.1.9 | MIT | Copyright (c) 2021-present Floating UI contributors |
| @floating-ui/utils | 0.2.12 | MIT | Copyright (c) 2021-present Floating UI contributors |
| @mantine/core | 7.17.8 | MIT | Copyright (c) 2021 Vitaly Rtishchev |
| @mantine/hooks | 7.17.8 | MIT | Copyright (c) 2021 Vitaly Rtishchev |
| @xyflow/react | 12.12.1 | MIT | Copyright (c) 2019-2025 webkid GmbH |
| @xyflow/system | 0.0.84 | MIT | Copyright (c) 2019-2025 webkid GmbH |
| classcat | 5.0.5 | MIT | Copyright © Jorge Bucaran <<https://jorgebucaran.com>> |
| clsx | 2.1.1 | MIT | Copyright (c) Luke Edwards <luke.edwards05@gmail.com> (lukeed.com) |
| d3-color | 3.1.1 | ISC | Copyright 2010-2026 Mike Bostock |
| d3-dispatch | 3.0.2 | ISC | Copyright 2010-2026 Mike Bostock |
| d3-drag | 3.0.1 | ISC | Copyright 2010-2026 Mike Bostock |
| d3-ease | 3.0.2 | BSD-3-Clause | Copyright 2010-2026 Mike Bostock; Copyright 2001 Robert Penner |
| d3-interpolate | 3.0.2 | ISC | Copyright 2010-2026 Mike Bostock |
| d3-selection | 3.0.1 | ISC | Copyright 2010-2026 Mike Bostock |
| d3-timer | 3.0.2 | ISC | Copyright 2010-2026 Mike Bostock |
| d3-transition | 3.0.2 | ISC | Copyright 2010-2026 Mike Bostock |
| d3-zoom | 3.0.1 | ISC | Copyright 2010-2026 Mike Bostock |
| get-nonce | 1.0.1 | MIT | Copyright (c) 2020 Anton Korzunov |
| react | 18.3.1 | MIT | Copyright (c) Facebook, Inc. and its affiliates. |
| react-dom | 18.3.1 | MIT | Copyright (c) Facebook, Inc. and its affiliates. |
| react-number-format | 5.4.5 | MIT | Copyright (c) 2020-present Sudhanshu Yadav |
| react-remove-scroll | 2.7.2 | MIT | Copyright (c) 2017 Anton Korzunov |
| react-remove-scroll-bar | 2.3.9 | MIT | Copyright (c) 2025 Anton Korzunov <thekashey@gmail.com> |
| react-style-singleton | 2.2.3 | MIT | Copyright (c) 2017 Anton Korzunov |
| react-textarea-autosize | 8.5.9 | MIT | Copyright (c) 2013 Andrey Popp |
| scheduler | 0.23.2 | MIT | Copyright (c) Facebook, Inc. and its affiliates. |
| tslib | 2.9.1 | 0BSD | Copyright (c) Microsoft Corporation. |
| use-callback-ref | 1.3.3 | MIT | Copyright (c) 2017 Anton Korzunov |
| use-composed-ref | 1.4.0 | MIT | (no copyright line published; see https://github.com/Andarist/use-composed-ref) |
| use-isomorphic-layout-effect | 1.2.1 | MIT | Copyright (c) Mateusz Burzyński |
| use-latest | 1.3.0 | MIT | Copyright (c) Andarist |
| use-sidecar | 1.1.3 | MIT | Copyright (c) 2017 Anton Korzunov |
| use-sync-external-store | 1.7.0 | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. |
| zustand | 4.5.7 | MIT | Copyright (c) 2019 Paul Henschel |

The build also includes the small module-preload helper that Vite (MIT,
2019-present VoidZero Inc. and Vite contributors) injects into its output.

## License texts for the bundled libraries

Each text applies together with the copyright notices in the table above.

### MIT

Applies to all MIT-licensed packages above.

```text
Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### ISC

Applies to `d3-color`, `d3-dispatch`, `d3-drag`, `d3-interpolate`, `d3-selection`, `d3-timer`, `d3-transition`, `d3-zoom`.

```text
Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### BSD-3-Clause

Applies to `d3-ease`.

```text
Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of the author nor the names of contributors may be used to
  endorse or promote products derived from this software without specific prior
  written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### 0BSD

Applies to `tslib`.

```text
Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY
AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.
```
