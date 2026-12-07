# DIO compatibility

| Component | Observed version | DIO use | Status |
|---|---:|---|---|
| Node.js | 24.22.3 | ESM runtime and built-in APIs | Verified locally |
| OMP | 19.3.0 | Agent tool discovery and extension host | Native tools are agent-facing; extension SDK importability is unverified |
| Tersio | 2.25.23 | Optional owner-mediated CodeGraph status | No verified programmatic owner transport is configured |
| CodeGraph CLI | 1.6.5 | Read-only audit evidence only | Not invoked by the Documenter runtime |
| Kreuzberg | package adapter in checkout | Existing PDF, DOCX and XLSX extraction path | Optional |
| Vale | not verified | Style validation | NOT_RUN when unavailable |
| lychee | not verified | Remote link validation | NOT_RUN offline |

DIO requires Node.js 26.13.1 or later. This compatibility record was captured on Node.js 24.22.3; the active CI target is Node.js 26.13.1. The current checkout's Node 26 qualification remains pending until that runtime is available locally or in CI.

The installed Tersio package owns CodeGraph installation, indexing, watchers and synchronization. DIO does not invoke those lifecycle paths. A future owner-mediated status transport can be injected into the provider; missing transport selects native source analysis.
