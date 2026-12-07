# SCRIBE 2.1.4 maintenance report

This page records the current maintain run for the SCRIBE repository. It is a companion report, not a replacement for the existing user, architecture, engine, migration, or validation pages.

## Run boundary

- Repository root: `/code/helpers/SCRIBE`.
- Git revision: `16e417240778f3d5fe566f6edae18c95d6db0166`.
- Documenter source snapshot: `68d6667de8f390b42265ba9f614555e41aef5b7857d3f4f36ac094ac66cd2a07`.
- Documentation root: `docs`, matching the repository's documented library destination.
- Inventory: 139 eligible text files, 17 Markdown documentation pages, 6 disclosed scan gaps, and no nested repository boundaries.
- Exclusions: ignored `.codegraph` state and `node_modules`; these are not documentation evidence.

Current persisted coverage contains 139/139 eligible file reviews and 17/17 documentation-page reviews. Eight source files currently map to supported claims and documentation; documented coverage remains partial.

## Current release facts

- `package.json` and the root lockfile report version `2.1.4` and require Node.js `>=26.13.1`.
- CI selects Node.js `26.13.1` for both the product and integrity jobs.
- The current installer artifact is `distribution/omp-documenter-2.1.4-install.mjs`; its committed checksum is verified.
- The current installed OMP probe observed `omp/19.4.7`. The isolated host matrix reported `/scribe status` and the legacy `/documenter status` path as available and passed. This does not qualify interactive scheduling, approval prompts, or worker fallback.

## Historical material

Prior release evidence, prior installer artifacts, and older OMP qualification records remain historical records. They are not silently rewritten by this maintenance run. Current guidance is in [the user guide](USER-GUIDE.md), [validation](VALIDATION.md), and [DIO compatibility](dio/COMPATIBILITY.md).

The DIO compatibility table still records OMP `19.3.0`; the `omp/19.4.7` result above is a newer observation from this run. The existing table remains preserved until a safe, evidence-backed page update is authorized.

Several existing pages retain older scope or qualification wording. The migration pages refer to `docs/documenter` as the default destination while the configured documentation root for this run is `docs`. Validation, roadmap and DIO release-note pages also retain dated OMP or Node qualification records. Those statements remain preserved as historical or unresolved material until their intended scope is confirmed.

## Core behavior review

The focused core review traced `src/index.js` and `scripts/documenter.mjs` through `runOperation`, state resolution, evidence/claim validation, publication journals, V2 lifecycle transitions, style selection, worker identity and bounded symbol/optional-capability adapters. Existing pages cover these responsibilities, but two source/documentation discrepancies remain open.

| Identifier | Current evidence | Impact | Resolution |
| --- | --- | --- | --- |
| U-MAINT-V2-STATE-DOC | `lib/state.mjs` and `lib/engine.mjs` resolve canonical writable state under `.scribe`, while some V2 prose still describes `.documenter/sets/`. | Operators may inspect or back up the wrong state directory. | Reconcile the V2 state wording with the current resolver and publish a safe page update. |
| U-MAINT-V2-CONTROL | V2 dispatch does not establish cancellation or progress propagation even though the outer operation accepts control fields. | Long-running lifecycle behavior remains undocumented and may not respond to cancellation as readers expect. | Trace callers and add an execution test before documenting cancellation or progress guarantees. |

Other reviewed limits remain explicit. Symbol inventories are non-exhaustive, optional graphs fall back conservatively, renderer detection does not build sites, and external output is not a multi-file transaction.

## Implementation gaps found

The following facts are source-backed implementation gaps and remain open because this run is limited to documentation and Documenter state changes.

| Identifier | Current evidence | Impact | Resolution |
| --- | --- | --- | --- |
| U-MAINT-HELP-VERSION | `scripts/documenter.mjs:26` hard-codes `2.1.2` in CLI help while `package.json` reports `2.1.4`. | Users can receive a stale version in help output. | Derive help text from package metadata, add a version-output regression test, then rerun the CLI suite. |
| U-MAINT-INSTALL-VERSIONS | `lib/installation.mjs:5` lists versioned installation paths through `2.1.3` and omits `2.1.4`. | Versioned 2.1.4 installations may not be discovered by reconciliation. | Add `2.1.4` through the supported version source, add discovery coverage, and rerun installation reconciliation tests. |

These gaps are not claimed as fixed by this report.

## Scan gaps and next work

The helper excluded one binary bundle, three oversized historical installer artifacts, and two binary Xberg fixtures from text review. Their paths and sizes remain in the persisted inventory. Remaining work is to resolve the open documentation/source questions, improve source-to-page claim mappings, and rerun strict checking after any authorized implementation or documentation updates.

## Evidence references

- Core source: `src/index.js`, `lib/engine.mjs`, `lib/state.mjs`, `lib/evidence.mjs`, `lib/verification.mjs`, `lib/workers.mjs`, `lib/style.mjs`, `lib/symbols.mjs`, `lib/symbol-graph.mjs`, and `lib/optional-capabilities.mjs`.
- Source and package metadata: `package.json`, `package-lock.json`, `scripts/documenter.mjs`, and `lib/installation.mjs`.
- Runtime and release policy: `.github/workflows/ci.yml`, `distribution/omp-documenter-install.sh`, and `distribution/omp-documenter-2.1.4-install.mjs`.
- Existing documentation: `docs/USER-GUIDE.md`, `docs/VALIDATION.md`, `docs/DOCUMENTATION-SET.md`, and `docs/dio/COMPATIBILITY.md`.
