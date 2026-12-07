# SCRIBE state migration and recovery

SCRIBE uses `.scribe/` as its canonical repository-local state directory for new mutating operations. Read-only operations do not create state. Existing valid `.documenter/` state is retained and can be migrated without deleting the legacy directory.

## Migration behavior

When `.scribe/` is absent and valid `.documenter/` state exists, the first mutating operation performs the supported migration. A durable receipt records the migration phase and outcome. The migration preserves the prior state as retained read-only history and makes `.scribe/` canonical. Published documentation is separate and remains at its configured destination, normally `docs/documenter/`.

If both directories exist, SCRIBE proceeds only when a recorded receipt proves their relationship. Otherwise it reports a state conflict and refuses to guess which state is authoritative. Preserve both directories and their contents until recovery determines the relationship. Do not manually copy, merge, rename, or remove them.

Malformed legacy state is not treated as empty state. Preserve it and use `doctor` to inspect available state and recovery information. Do not use a fresh initialization to bypass a conflict.

## Inspect and recover

Run from the project root. These commands inspect or recover repository state; none is a substitute for reviewing the reported evidence.

```text
/scribe status
/scribe doctor
/scribe resume --run-id RUN_ID
/scribe archives
/scribe restore --archive-id ARCHIVE_ID
```

The standalone CLI exposes the corresponding operations when `scribe` is installed:

```bash
scribe status --root /path/to/project
scribe doctor --root /path/to/project
scribe doctor --migration-status --root /path/to/project
scribe doctor --verify-state --root /path/to/project
scribe doctor --repair-state --dry-run --root /path/to/project
scribe doctor --backups --root /path/to/project
scribe doctor --restore-backup legacy --dry-run --root /path/to/project
scribe resume --root /path/to/project --run-id RUN_ID
scribe archives --root /path/to/project
scribe restore --root /path/to/project --archive-id ARCHIVE_ID --dry-run
```

Use `status` and `doctor` first. Inspect the exact migration receipt, phase, directory contents, and any lock evidence. `doctor` diagnoses state; it does not authorize deleting a lock or choosing one of two conflicting directories. Resume only the run identified by its retained run ID and phase. Review a restore dry-run and its expected hashes before requesting a restore without `--dry-run`. Preserve archives and receipts as recovery evidence.

## Installation cleanup

Installation cleanup is separate from project-state migration. `scribe doctor --legacy` inventories known SCRIBE and legacy installation paths. `scribe doctor --cleanup --dry-run` previews verified duplicate installations. `scribe doctor --cleanup` removes only owned duplicates and writes a cleanup receipt. Unknown paths remain untouched.

Rollback backups under `~/.local/share/scribe-install-backups/` remain until explicitly removed. The default retention policy preserves project-state backups and migration receipts.
The installer marker proves package ownership and version identity. It does not contain a complete historical file digest. Unknown or unmarked paths are preserved; review marked legacy directories with local edits before cleanup.
If the command is unavailable, start a new OMP session after confirming that the extension is linked. The `/documenter` alias and `omp-documenter` package identity remain compatibility options. If state still conflicts, stop mutating operations and preserve both directories for a maintainer to inspect.

## Limits

Migration receipts establish the recorded local transition; they do not prove that every published page is semantically correct. `repair-state` only applies an unambiguous retained migration. `restore-backup` previews the retained legacy backup and refuses to overwrite valid `.scribe` state. Export and deletion of backups require an explicit future operator workflow. A state check does not qualify an OMP host or dashboard. Dashboard behavior and host discovery remain unverified unless supported by a receipt for the exact environment. Never remove `.documenter/` merely because migration completed; retained legacy history is intentional.
