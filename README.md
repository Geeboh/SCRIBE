# SCRIBE

**Source-grounded Code Reference & Intelligent Bookkeeping Engine**

*Your code tells the story. SCRIBE makes it readable.*

SCRIBE is the documentation intelligence extension for Oh My Pi (OMP). Its skill investigates a repository and writes human-readable documentation. Its deterministic engine inventories files, validates evidence locations and hashes, tracks coverage, and protects existing documentation during publication.

## Install

Install release `v2.1.5-revised.1` with Node.js 26.13.1 or later, OMP, npm, and curl:

```bash
curl -fsSLo /tmp/omp-documenter-install.sh https://raw.githubusercontent.com/Geeboh/SCRIBE/v2.1.5-revised.1/distribution/omp-documenter-install.sh
bash /tmp/omp-documenter-install.sh
```

The default release installer is verified against an embedded SHA-256 digest. Override the release base URL only when supplying its matching checksum file. The installer stages a new package before linking or replacing an existing installation.

Update an owned installation with:

```bash
bash /tmp/omp-documenter-install.sh --update
```

Uninstall the owned extension without deleting project state or published documentation:

```bash
curl -fsSLo /tmp/omp-documenter-uninstall.sh https://raw.githubusercontent.com/Geeboh/SCRIBE/v2.1.5-revised.1/distribution/omp-documenter-uninstall.sh
bash /tmp/omp-documenter-uninstall.sh
```

The uninstall wrapper validates ownership before deleting the installation.

During an update, SCRIBE keeps one active implementation, retains a verified rollback backup, and removes only verified owned duplicate installations. Use `scribe doctor --legacy` to inspect candidates and `scribe doctor --cleanup --dry-run` before cleanup.

## Start here

From an OMP session at the repository root:

```text
/scribe initial
```

Use `/scribe maintain` after code changes. The guided workflow is `/scribe wizard`; `/scribe wizard yolo` uses autonomous defaults while retaining its required settings form.

For a one-session load, use `omp --extension /absolute/path/to/installed/package`. For standalone integrity and recovery operations, use the installed `scribe` command:

```bash
scribe status --root /path/to/project
scribe check --root /path/to/project --strict
scribe doctor --root /path/to/project
```

## Everyday commands

| OMP command | Purpose |
| --- | --- |
| `/scribe initial` | Inventory scope, investigate, document, and report gaps. |
| `/scribe maintain` | Reassess changed source and update documentation safely. |
| `/scribe status` | Inspect current coverage and attention items without changing state. |
| `/scribe check` | Check integrity, freshness, page changes, and supported local links. |
| `/scribe check --strict` | Also enforce defined review and documentation coverage. |
| `/scribe doctor` | Inspect state, locks, and incomplete operations. |
| `/scribe resume --run-id RUN_ID` | Resume the named interrupted run. |
| `/scribe archives` | List retained archives. |
| `/scribe restore --archive-id ARCHIVE_ID` | Restore from a reviewed archive. |

`scribe` is the standalone command. `/documenter` and `omp-documenter` remain compatibility aliases and identifiers. The legacy `documenter_state` tool remains available to existing OMP integrations.

## State and published documentation

New mutating operations use `.scribe/`. Read-only operations do not create state. Valid `.documenter/` state migrates safely, with a durable receipt, and remains retained read-only. If both directories exist without a receipt proving their relationship, SCRIBE stops with a conflict. Do not merge or delete either directory manually. See [state migration and recovery](docs/STATE-MIGRATION.md).

Published pages remain under `docs/documenter/` by default, or under the configured destination. State migration does not move published pages.

## Documentation

- [User guide](docs/USER-GUIDE.md)
- [SCRIBE identity migration](docs/SCRIBE-MIGRATION.md)
- [State migration and recovery](docs/STATE-MIGRATION.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Engine reference](docs/ENGINE.md)
- [Validation and limits](docs/VALIDATION.md)
- [Roadmap](docs/ROADMAP.md)
- [OMP skill](skills/omp-documenter/SKILL.md)

The package declares Node.js 26.13.1 or later. A manual Node.js 26.13.1 qualification receipt covers a temporary copy of the current working tree; clean-release and interactive OMP qualification remain separate. See [validation and limits](docs/VALIDATION.md).
