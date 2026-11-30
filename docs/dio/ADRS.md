# DIO architecture decisions

## ADR-001. OMP integration boundary

Status: Accepted.

OMP 19.3.0 exposes native AST, LSP, task and extension surfaces to the agent runtime. The Documenter extension uses its existing `pi` registration API and does not import private OMP internals. Native source adapters remain usable when agent-only tools are unavailable.

## ADR-002. Tersio ownership

Status: Accepted.

Tersio 2.25.23 owns CodeGraph installation, indexing, watchers and synchronization. Documenter accepts only an injected owner-mediated status transport. The current runtime has no such transport and therefore uses native source analysis. Documenter never writes `.codegraph` bytes.

## ADR-003. Identity and freshness

Status: Accepted.

Provider identity includes canonical root, Git common directory, worktree directory, object format, remote fingerprint, submodule fingerprint, branch, HEAD and dirty source paths. A source snapshot hashes relevant files. Missing graph provenance limits trust to `DISCOVERY_ONLY`.

## ADR-004. Evidence storage

Status: Accepted.

Documenter keeps a versioned JSON ledger under `.documenter/dio-ledger.json`. Legacy `.documenter/ledger.json` remains untouched and loads as an unverified migration view. Writes use expected-version checks, a writer lock directory, a temporary file, `fsync`, and atomic rename. No new database dependency is required.

## ADR-005. Impact fallback

Status: Accepted.

Changed source paths reverify linked claims. Unknown dependency relationships widen the plan to module or repository scope. The plan records the fallback reason.

## ADR-006. Manual content and archives

Status: Accepted.

Existing v2 lifecycle code keeps preview, archive, expected-hash, atomic promotion, conflict, resume and restore protections. Human-managed pages are preserved unless an explicit mode releases them.

## ADR-007. Reference ingestion

Status: Accepted.

Markdown, text, HTML and JSON references are read with size and page limits. Raw reference text is omitted from normal results unless `includeRaw` is explicit. Prompt-injection phrases are recorded as input observations and never become operational instructions.

## ADR-008. Dashboard and settings

Status: Accepted.

The dashboard is a single Node HTTP control plane on loopback. LAN mode requires bearer authentication, same-origin checks, server-side allowed roots, and explicit TLS key and certificate files. Settings resolve run, project, global and built-in layers. Tersio usage state is not copied.

## ADR-009. Benchmark semantics

Status: Accepted.

Benchmarks repeat controlled variants and record wall time, CPU time, RSS, output divergence inputs and environment. Token and cost values stay `unavailable` without a metered source. The default local benchmark reports correctness as `NOT_MEASURED` rather than inventing a ground truth.

## ADR-010. Packaging and rollback

Status: Accepted.

DIO adds no mandatory dependency. Release preparation uses repository scripts, SHA-256 traceability and existing archive restore. External publication, package installation and CodeGraph rollback remain outside the local release boundary.
