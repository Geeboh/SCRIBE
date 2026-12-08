# SCRIBE release checklist

Use this checklist to separate pack evidence, product checks, host qualification, and publication. A completed handoff pack is not a qualified product release.

## Identity and scope

- [x] Historical 2.1.1 handoff recorded product version and source revision.
- [x] Record handoff pack version `1.0.0` separately from product version.
- [x] Record working-tree state and artifact hashes.
- [x] State implemented core, optional adapters, and unsupported scope.
- [x] Licence selected as MIT in `LICENSE`; third-party provenance remains explicit.

## Historical 2.1.1 implementation evidence

The entries below describe the earlier 2.1.1 release work. They are retained as historical records and do not qualify current package version 2.1.5.

- [x] `release-2.1.1-evidence.json` records checks, installer lifecycle smoke, artifact hash and documentation sources for that release.
- [x] The recorded clean release worktree ran `npm run check`, `npm test`, wrapper syntax/help, generated-guide validation and release-evidence generation.
- [x] Install, `--update`, and uninstall were exercised against a local artifact server with a fake OMP host. Project state was not touched.
- [ ] Node.js 22 and 26 clean-worktree reruns, Bun, Vale, lychee, remote links and full live OMP host qualification were deferred at that time.

Generate a metadata skeleton from repository facts:

```bash
SOURCE_DATE_EPOCH="$(git show -s --format=%ct HEAD)" \
  node scripts/release-evidence.mjs --root . --output release-evidence.json
```

The generator records the Git revision, package hash, Node runtime, declared matrix gaps, and live-host gap. It does not run tests, load OMP, discover skills, exercise adapters, measure performance, or decide licensing. `SOURCE_DATE_EPOCH` makes `generatedAt` reproducible. Omit it when recording the generation time instead.

## Generate and inspect documentation

```bash
node scripts/generate-guide.mjs --root . --output docs/DOCUMENTATION-GUIDE.md
```

Confirm that the output contains these canonical sources in this order:

1. `README.md`
2. `docs/USER-GUIDE.md`
3. `docs/ARCHITECTURE.md`
4. `docs/ENGINE.md`
5. `docs/VALIDATION.md`
6. `docs/ROADMAP.md`

The guide generator validates all source files before writing. It writes one derived Markdown file, rewrites local links for the output location, and does not fetch remote content. It fails on a missing source, duplicate source, or output path that is also a source.

## Run implementation checks

Run the checks supported by the candidate and retain command, revision, runtime, exit status, and artifact paths:

```bash
node --test tests/*.test.mjs
node --check src/index.js
node --check lib/engine.mjs
node --check scripts/documenter.mjs
node --check scripts/generate-guide.mjs
node --check scripts/release-evidence.mjs
```

These commands establish only the checks that actually ran. A pack verifier establishes pack integrity, not product behavior. A mock OMP host is not a real OMP host qualification.

## Qualify the runtime and host

The package declares Node.js `>=26.13.1`. The current manual receipt records a passed Node.js 26.13.1 run on a temporary copy of the current working tree. A clean release checkout still requires a separately bound receipt.

| Row | Required checks | Observed state |
| --- | --- | --- |
| Node.js 26 | Product suite, syntax, benchmark, and integrity checks | `passed with limitations`; see `qualification/current-2026-12-08.json` |
| Real OMP host | Load, skill discovery, tool schema, read/write approval classification, and status/scan invocation | Limited isolated observation only |

The checked-in manual receipt records OMP `19.4.8` project-scoped discovery, read/write tool calls and named matrix checks. It does not qualify general OMP compatibility, interactive scheduling, approval prompts, worker execution or fallback. Earlier OMP `19.2.1` and `19.4.7` results are historical. A live host run must name the OMP version and source revision. Record adapter versions only when observed. The v2 pack source reference `bf4a54ec5e1ae9ad6eb7a46c52a3ea059e24e329` is not proof that the installed host matches it.

## Record emulator evidence separately

Run the explicit host emulator to check the adapter contract. Treat its result as emulation only, not as a real OMP host result.

- [ ] Confirm the receipt sets `evidenceClass` to `emulated-host`, `qualificationStatus` to `emulated-only`, and `liveObserved` to `false`.
- [ ] Confirm the receipt names covered interactions and limitations.
- [ ] Keep the receipt out of the real-host matrix and live-host qualification claims.

The emulator covers the host API shape supplied to the adapter, including registration, prompt scheduling decisions, bounded roots, error handling, and synthetic tool decisions. It does not qualify real OMP loading, schema acceptance, approval enforcement, interactive model turns, worker execution, fallback, dashboards, status output, or unrelated-plugin compatibility. Qualify those behaviors against a named live OMP host and version.


## Verify lifecycle and readers

- [ ] Migrate legacy `.documenter` state to `.scribe` with original hashes, archive verification, manual-edit preservation, and rollback manifest.
- [ ] Verify archive, staging, validation, promotion, interruption, resume, and restore.
- [ ] Verify destination relocation preserves `setId` and path mappings.
- [ ] Verify `frontpagePolicy` `none`, `root`, and `all` with exact path manifests.
- [ ] Verify saved Existing, usable Existing, Fresh, and explicit source-failure style paths.
- [ ] Run reader journeys with separate evidence for factual accuracy and usability.
- [ ] Record non-Markdown format limits, unknown languages, unsupported adapters, and open conflicts.

## Final disposition

Use one exact statement:

- **Implementation complete:** required implementation checks have evidence.
- **Complete with documented gaps:** accessible work is complete, with precise missing checks and impact.
- **Qualified release candidate:** the declared matrix and required gates passed for the identified artifact.
- **Published release:** an authorised publication succeeded and its destination was verified.

A local artifact can be ready while host qualification is unavailable. Publication is never inferred from passing tests or from a generated skeleton.
