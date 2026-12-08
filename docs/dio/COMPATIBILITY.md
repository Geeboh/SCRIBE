# DIO compatibility

| Component | Observed version | DIO use | Status |
|---|---:|---|---|
| Node.js | 26.13.1 | ESM runtime and built-in APIs | Manual receipt passed on a temporary copy; clean-release qualification remains separate |
| OMP | 19.4.8 | Agent tool discovery and extension host | Manual receipt covers project discovery, read/write tools and named matrix checks; interactive workflow remains unqualified |
| Tersio | 2.25.23 | Optional owner-mediated CodeGraph status | No verified programmatic owner transport is configured |
| CodeGraph CLI | 1.6.5 | Read-only audit evidence only | Not invoked by the Documenter runtime |
| Kreuzberg | package adapter in checkout | Existing PDF, DOCX and XLSX extraction path | Optional |
| Vale | not verified | Style validation | NOT_RUN when unavailable |
| lychee | not verified | Remote link validation | NOT_RUN offline |

The package requires Node.js 26.13.1 or later. The manual receipt records package, syntax, benchmark, example, renderer, host-matrix and distribution checks on a temporary copy. Interactive OMP workflows, approval prompts, scheduling, worker execution and fallback remain unqualified. See [validation and limits](../VALIDATION.md).

The installed Tersio package owns CodeGraph installation, indexing, watchers and synchronization. DIO does not invoke those lifecycle paths. A future owner-mediated status transport can be injected into the provider; missing transport selects native source analysis.
