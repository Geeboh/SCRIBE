# Validation and limits

## Current SCRIBE candidate

- Package version: 2.1.5.
- Candidate working revision: see the workspace-only `.overhaul/documenter-v2/work/RELEASE-EVIDENCE.md`; release artifacts are generated separately and `.overhaul` is not shipped.
- Declared runtime requirement: Node.js `>=26.13.1`, from `package.json`.
- Current Node.js 26 qualification: **passed with limitations** in `qualification/current-2026-12-08.json`. The receipt covers a temporary copy of the current working tree on Node.js 26.13.1 with 196 tests passed, no failures and one unavailable OCR fixture skipped; clean-release qualification remains separate.
- Runtime dependencies: Node built-ins; Git for Git-repository fixtures; repository-local Android Open Source Project Xberg fixtures under `tests/fixtures/xberg/`.
- Automated suite command: `npm test`.

The current Node.js 26 receipt covers the package suite, syntax, benchmark, example, renderer, host-matrix and distribution checks. It does not qualify interactive OMP scheduling, worker execution or fallback.

## Historical validation records

The following results describe prior runs and must not be read as current candidate qualification:

- The recorded 178-test run passed locally on Node.js 26.13.1; one OCR fixture test was skipped because its fixture was not provisioned.
- The recorded CI configuration selected Node.js 26.13.1. That configuration is not evidence that the current checkout was tested.

The current runtime requirement remains Node.js 26.13.1 or later. Live OMP workflow qualification remains partial.

## What the automated tests establish

| Area | Observed result |
| --- | --- |
| Initial inventory | Scanning alone gives no review or documentation credit. |
| Freshness | Live status sees additions, changes and deletions, including unrelated source changes. |
| Worker handoff | Records from a stale source snapshot are rejected. |
| Evidence validation | Incorrect hashes, invalid ranges and missing uncertainty explanations are rejected. |
| Empty files | Evidence uses exactly `0,0`; empty repositories are not declared complete. |
| Manual content | Existing manual pages and manually edited generated pages are preserved. |
| Concurrent page edit | An edit during replacement preparation is preserved and a proposal is saved. |
| Retirement | Deleted-source records can be archived with their original contents and reasons. |
| Documentation audit | Existing and generated pages require explicit review; manual pages are visible to link checks. |
| Repository scope | Nested repositories, unavailable submodules, ignored paths and sensitive filename patterns are handled explicitly. |
| File boundaries | Traversal, symbolic links, hardlinked outputs and unsafe state paths are refused. |
| Git inspection | Repository fsmonitor callbacks are disabled and inherited Git routing variables do not redirect the scan. |
| Writer coordination | Existing locks are not stolen and normal failures release acquired locks. |
| Branch policy | Required branch prefixes are enforced without Git mutations. |
| Local Markdown links | The implemented file/heading subset detects broken local references. |
| OMP adapter with mock host | Commands register without startup writes, modes start or queue appropriately, roots are bounded, errors are marked, and human status preserves totals. |
| CLI | Exit codes distinguish success, invalid input and incomplete/conflicting results. |
| Distribution | The installer reproduces every packaged file byte-for-byte, refuses existing destinations and refuses symlinked destination parents. |

These test descriptions are records from earlier runs, not results of a current test run. Tests establish only the observed cases, not correctness for all possible repositories or concurrent filesystem behavior.
## Explicit host-emulator evidence

The explicit emulator is adapter-contract evidence. It models the host API shape used by the adapter and records which emulated interactions completed. It does not load SCRIBE into OMP or observe a live host.
The current deterministic receipt is `qualification/emulated-omp-2026-12-08.json`.

The modeled contract covers extension registration and startup side effects; command and tool registration; prompt delivery for idle and busy sessions; bounded session roots; malformed and cancelled operations. These checks show how the adapter responds to the supplied mock host. They do not show that a real host accepts the API or enforces its metadata.

Every emulator receipt must set `evidenceClass` to `emulated-host`, `qualificationStatus` to `emulated-only`, and `liveObserved` to `false`. The receipt must state its limitations. Do not use it as a real-host matrix result or as evidence of live OMP qualification.

The emulator does not qualify OMP extension loading, real tool schemas or approval enforcement, interactive scheduling, model turns, worker execution, fallback, dashboard behavior, or compatibility with unrelated plugins. Those claims require separate evidence from the named live host and version.


## Roadmap adapter qualification

- The checked-in manual receipt records OMP `19.4.8` project-scoped plugin discovery, read and write tool calls, and the named host matrix. The matrix only checks extension loading and named status commands; it does not qualify general OMP compatibility, interactive scheduling, approval prompts, worker execution or fallback. Missing hosts remain `unavailable` unless `--require-host` is supplied.
- `lib/symbols.mjs` uses Tree-sitter `0.21.1` with JavaScript `0.23.1`, Python `0.23.3` and TypeScript `0.23.2` grammars when available, with lexical fallback and explicit non-exhaustive semantic limits.
- `lib/optional-capabilities.mjs` provides explicit dependency/impact traversal, baseline-preserving Markdown section merge receipts, and content-addressed lexical indexing with add/change/remove invalidation.
- `lib/verification.mjs` records bounded argv-example execution receipts and detects MkDocs, Docusaurus and Sphinx configuration. Renderer execution remains explicit and unclaimed until a project command runs.
- `.github/workflows/ci.yml` includes an `integrity` job for example receipts, renderer detection, host probing, tests and syntax checks. Workflow configuration does not itself establish that a current job passed.
- Current documentation target is GitHub-rendered Markdown with images and local links. Full site creation and hosted renderer execution are deferred to the long-distance roadmap.
- Semantic search remains disabled without a measured semantic backend. Indexed lexical search is the supported deterministic fallback.

## Offline semantic-search baseline

The repository-local baseline uses 15 documents, 10 source files, 5 Markdown pages, JavaScript, TypeScript and Python, 20 queries, top-3 retrieval and 5 repetitions. Offline mode uses no network, embeddings or external model.

The starting budgets are a serialized index under 128 KiB, average query latency under 5 ms and p95 latency under 10 ms. Five runs passed with 100% expected-path recall at top 3. The index was 32,243 bytes. Median run average latency was 0.010 ms. Median p95 latency was 0.019 ms.

This is a synthetic smoke baseline, not a capacity or semantic-quality claim. Evidence is in `.overhaul/documenter-v2/work/SEMANTIC-SEARCH-EVIDENCE.json`.

## Real GitHub lexical ranking comparison

The offline evaluator ran against three pinned GitHub repositories: `psf/requests`, `fastapi/fastapi` and `sindresorhus/p-map`. The corpus contained 3,092 text documents and 50 hand-labeled queries. Each ranking mode ran five repetitions at top 5 with no network, embeddings or external models.

The overlap ranker reached 0.640 top-5 recall and 0.5377 mean reciprocal rank. Optimized `weighted-v1` reached 0.700 recall and 0.7133 mean reciprocal rank. This is a +0.060 recall gain and +0.1757 MRR gain, or +32.67% relative MRR.

Median aggregate average latency was 0.268 ms for overlap and 10.825 ms for weighted-v1. Median aggregate p95 latency was 0.657 ms and 21.108 ms. Candidate scoring now uses query-token postings and avoids per-document field Set allocation, but weighted-v1 remains much slower.

Overlap remains the default ranking. Weighted-v1 stays opt-in because ranking gains justify retaining a candidate, not changing the default. Evidence is in `.overhaul/documenter-v2/work/REAL-REPO-LEXICAL-EVIDENCE.json`.

## Historical normal OMP profile qualification

The earlier OMP `19.2.1` status, check and initial dry-run dispatch observations are historical. Interactive fixture attempts emitted only session and extension notices, with no model turn, tool call, approval event or worker event. Busy scheduling, approval prompts, worker execution and worker fallback were not qualified. Evidence is `.overhaul/documenter-v2/work/NORMAL-OMP-QUALIFICATION.json`.

## Independent skill exercise

The skill was exercised separately against a small local JavaScript repository containing configuration code, a URL-description function, tests and pre-existing operator notes. This exercise used the standalone CLI rather than a live OMP host.

The run created 11 pages and preserved the original operator page byte-for-byte. It reviewed and documented all 4 source/configuration/test files and separately reviewed all 12 documentation pages. The existing fixture tests passed 2/2, and inspected local smoke examples ran successfully.

The agent correctly distinguished a function returning a launch URL from an actual service implementation. It retained the operator's mounted-volume note as attributed knowledge, identified an absent startup script, and explained that a configured port can differ from the code default. It did not invent a deployment or minimum supported runtime.

The final report retained 3 open unknowns and 3 unsettled claims, with no stale records or broken local links. It reported **complete with gaps**, and both mechanical checks remained unsuccessful because the unknown/conflicting claims were intentionally retained. This is the expected honest outcome for missing external evidence; all-files-reviewed coverage did not become a claim of complete verification.

This small exercise is evidence that the skill can follow the workflow on a realistic ambiguity. It does not establish quality, speed or cost across large repositories or actual parallel OMP workers.

## OMP API evidence

The adapter follows current upstream documentation for an extension factory, `omp.extensions`, conventional sibling skills, command/tool registration, injected `pi.zod`, `sendUserMessage` scheduling and `isError` results. Relevant source links are listed in [architecture](ARCHITECTURE.md#upstream-references).

The adapter's mock-host tests are supplemented by historical isolated OMP extension-loading records. Earlier OMP `19.2.1` and `19.4.7` references are historical. The current manual receipt records OMP `19.4.8` project-scoped discovery and read/write tool calls. Busy scheduling, approval prompts, worker execution and fallback remain unqualified. The historical product suite recorded Bun 1.4.5, which does not qualify the current Node.js 26 candidate.
The isolated OMP launcher returned public OCR `status` and `doctor` reports and a live `documenter_inspect status` tool result in JSON mode using the repository-local fixture. Normal-profile scheduling, approval prompts, worker fallback and unrelated-plugin compatibility remain partial.

## Benchmark qualification

The qualification command is `node scripts/benchmark.mjs --output PATH`. It creates 50 source files and one documentation page with 100 broken links, then runs `status` and `check` in five alternating repetitions. Its benchmark-only receipt checks exact run shape, fixture totals, status median under 100 ms, check median under 150 ms, maximum RSS delta under 64 MiB and maximum serialized result under 1 MiB. It does not enforce worker, core or total-memory budgets.

The earlier Node.js v24.22.3 measurements are historical smoke data from a different benchmark implementation. They do not qualify the current five-run receipt or the Node.js 26 candidate.

## Limits that must remain visible

1. The engine checks recorded evidence and freshness; the agent must establish semantic support.
2. Symbol lists are agent-declared. No universal parser, complete call graph or exhaustive symbol denominator is implemented.
3. Source-snapshot invalidation is conservative. Dependency-specific incremental revalidation is a future improvement.
4. The publisher protects whole pages. It does not automatically merge human prose or adopt manually edited pages.
5. File and documentation coverage are scoped measures. Report ignored paths, exclusions, binary/unavailable inputs and non-Markdown documentation formats separately.
6. Markdown link checks cover the documented subset. Complex syntax, remote URLs and renderer-specific behavior require separate checks.
7. Parallel-worker configuration directs the skill to use the host's available tools. It is not an independent worker scheduler or model router.
8. Filename-based secret handling is incomplete by nature. The agent must avoid leaking secrets found in unexpected locations.
9. The writer lock coordinates cooperating Documenter operations. It does not prevent external editors from writing.
10. Journals support recovery, but page content and ownership are not one atomic transaction. A crash may require a reviewed repair.
11. No deployment commands, application services, package installations or repository test suites are run by the engine. Runtime verification is a separate authorized agent action.

## Reproduce the package checks

From the installed package directory:

```bash
node --test tests/*.test.mjs
node --check src/index.js
node --check lib/engine.mjs
node --check scripts/documenter.mjs
node --check scripts/build-distribution.mjs
```

To create a new self-contained installer from the installed source:

```bash
node scripts/build-distribution.mjs /absolute/path/to/new-installer.mjs
```

The output path must not already exist. The build includes code, skill references, templates, tests, qualification receipts and user documentation; it does not include `.scribe` or retained `.documenter` state, a `.git` directory, dependencies or unrelated workspace files.

