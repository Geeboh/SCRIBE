# SCRIBE

**Source-grounded Code Reference & Intelligent Bookkeeping Engine**

*Your code tells the story. SCRIBE makes it readable.*

SCRIBE is an Oh My Pi documentation intelligence system: an extension package combining an agent skill with a deterministic integrity engine. The agent investigates the repository and writes clear, human-friendly explanations. The engine inventories files, checks evidence locations and hashes, tracks coverage, and protects existing documentation when pages are published.

Documentation must describe what the code actually does—not what an AI assumes it does. Unknown facts remain visible, with their impact and practical steps to resolve them. This repository has also documented itself using SCRIBE.

> **Compatibility:** SCRIBE is the new project name. The existing `/documenter` command, `omp-documenter` plugin identifiers, installation directories, and `.documenter/` project state are retained for now to avoid breaking existing installations. A future CLI/identifier migration should be explicit, tested, and backward compatible.
## Install without coding

Run this from a terminal with Node.js 22 or later, OMP, npm, and curl:

```bash
curl -fsSL https://raw.githubusercontent.com/Geeboh/omp-documenter/main/distribution/omp-documenter-install.sh | bash
```

The installer verifies the release checksum, installs to `~/.local/share/omp-documenter`, approves only the pinned native build scripts, and links the plugin to your user OMP profile. Start a new OMP session, then run `/documenter initial`.

Update the owned installation:

```bash
bash /tmp/omp-documenter-install.sh --update
```

Uninstall without deleting project documentation state:

```bash
curl -fsSL https://raw.githubusercontent.com/Geeboh/omp-documenter/main/distribution/omp-documenter-uninstall.sh | bash
```


## Start here

1. Install or unpack this package into a permanent directory outside the repository you want to document. Run `npm install --omit=dev` in that directory to install the pinned native Xberg backend. If the backend is unavailable, Markdown and plain-text workflows still work.
2. Link it to OMP:

   ```bash
   omp plugin link /absolute/path/to/omp-documenter
   ```

3. Start a new OMP session in the root of the repository you want to document:

   ```bash
   cd /path/to/your/project
   omp
   ```

4. Run the initial documentation workflow:

   ```text
   /documenter initial
   ```

For a guided run, use the wizard. It collects workflow, destination, style, front-page, checking, and optional project/release update choices before continuing:

```text

/documenter wizard
```
For autonomous defaults, use `/documenter wizard yolo`. It still collects required operational settings in one form, records autonomous decisions as `agent-yolo`, and does not wait for approval pauses.

5. After code changes, run the maintenance workflow:

   ```text
   /documenter maintain
   ```

The directory passed to `plugin link` must remain available. For a single session, load the package directory with `omp --extension /absolute/path/to/omp-documenter` instead.

## Install, repair, update, and uninstall

### Install the latest GitHub release

Download the release wrapper directly from GitHub. It verifies the installer checksum, installs into `~/.local/share/omp-documenter`, approves only the four pinned Tree-sitter native scripts, rebuilds them, and links the package to the user OMP profile.

```bash
curl -fsSL https://raw.githubusercontent.com/Geeboh/omp-documenter/main/distribution/omp-documenter-install.sh | bash
```

Pin a release when you need reproducibility:

```bash
curl -fsSL https://raw.githubusercontent.com/Geeboh/omp-documenter/v2.1.2/distribution/omp-documenter-install.sh | bash
```

### Repair or update the installation

Run `--update` to redownload the verified installer, rebuild dependencies, and replace the owned stable installation with rollback protection:

```bash
/tmp/omp-documenter-install.sh --update
```

Direct update from GitHub:

```bash
curl -fsSL https://raw.githubusercontent.com/Geeboh/omp-documenter/main/distribution/omp-documenter-install.sh | bash -s -- --update
```

Use `--fresh` only when `--update` cannot repair an owned installation:

```bash
/tmp/omp-documenter-install.sh --fresh
```

Use `--dir /absolute/path` for a separate owned installation. The wrapper migrates an owned versioned installation to the stable directory.

### Uninstall

Download and run the matching latest wrapper. It unlinks the user OMP plugin and removes only an owned stable or legacy installation. Project `.documenter` state remains:

```bash
curl -fsSL https://raw.githubusercontent.com/Geeboh/omp-documenter/main/distribution/omp-documenter-uninstall.sh \
  -o /tmp/omp-documenter-uninstall.sh
chmod +x /tmp/omp-documenter-uninstall.sh
/tmp/omp-documenter-uninstall.sh
```

## What is included

| Part | Purpose |
| --- | --- |
| OMP command `/documenter` | Start initial documentation or maintenance; show status; run mechanical checks. |
| OMP tool `documenter_state` | Give the agent a consistent interface for inventory, records, coverage and safe publication. |
| Skill `omp-documenter` | Define evidence standards, investigation, parallel review, documentation structure and editorial quality. |
| Standalone CLI | Run the same integrity engine without a model or OMP session. |
| Repository state | Keep hashes, coverage, findings, unknowns, page ownership and update journals in `.documenter/`. |
| Tests | Exercise preservation, evidence validation, freshness, repository boundaries and command integration. |

## Everyday commands

| Command in OMP | Result |
| --- | --- |
| `/documenter initial` | Inventory the repository, investigate components, fill missing documentation and report remaining gaps. |
| `/documenter wizard` | Collect run choices in one form, then complete the selected documentation workflow and optional project/release updates. |
| `/documenter maintain` | Compare the current repository with previous evidence, update safe-to-replace pages, preserve edited content and flag uncertainty. |
| `/documenter status` | Recheck live files and show current coverage and attention items without changing state. |
| `/documenter check` | Check mechanical integrity, stale records, page changes and supported local links. |
| `/documenter check --strict` | Also require the defined scope to have current review and documentation coverage with no unresolved gaps. |

Parallel component reviews default to **automatic, with up to three workers plus the coordinator**, where OMP exposes worker tools. The coordinator owns the final documentation and state. If workers are unavailable, the same workflow runs sequentially.

## Standalone CLI and recovery

Use the installed package for read-only reports and interrupted-run recovery:

```bash
DOCUMENTER="$HOME/.local/share/omp-documenter"
node "$DOCUMENTER/scripts/documenter.mjs" status --root /path/to/your/project
node "$DOCUMENTER/scripts/documenter.mjs" check --root /path/to/your/project --strict
node "$DOCUMENTER/scripts/documenter.mjs" doctor --root /path/to/your/project
node "$DOCUMENTER/scripts/documenter.mjs" resume --root /path/to/your/project --run-id RUN_ID
```

Use `--update` to repair the installed package. Use `doctor`, `resume`, and a reviewed `restore` plan to repair interrupted repository operations.

## Read next

- [User guide](docs/USER-GUIDE.md): installation, initial runs, maintenance, configuration and recovery.
- [Architecture and recommendations](docs/ARCHITECTURE.md): responsibilities, evidence model, parallel work and tradeoffs.
- [Engine reference](docs/ENGINE.md): exact CLI and JSON contracts.
- [Validation and limits](docs/VALIDATION.md): what has been checked and what needs a real OMP host.
- [Roadmap](docs/ROADMAP.md): useful next improvements, in priority order.
- [Agent skill](skills/omp-documenter/SKILL.md): the instructions OMP follows.

## Compatibility and v2 lifecycle

Documenter 2.1.2 requires Node.js 22 or later. The local release verification passes 164 tests on Node.js 24.23.0, with one OCR fixture test skipped because the fixture was not provisioned. Node.js 22 and 26 remain CI matrix checks. Live OMP workflow qualification remains partial.

The v2 engine retains `scan`, `status`, `record`, `publish`, and `check`. It adds guarded `preview`, `plan`, `overhaul`, `archive`, `stage`, `validate`, `promote`, `resume`, `archives`, `restore`, `page`, `style`, `doctor`, `details`, and `ocr` actions. Use the repository-relative lifecycle documented in [the user guide](docs/USER-GUIDE.md) and [the documentation-set reference](docs/DOCUMENTATION-SET.md).

External output, semantic search, automatic section merging and proprietary providers remain unsupported core capabilities. PDF and DOCX style sources are qualified through pinned `@xberg-io/xberg` 1.5.4. Generic authenticated acquisition is origin-scoped and rejects login pages, redirects and rejected credentials. `tessdata_best`, visual layout fidelity and named-provider login remain unqualified.
Local OCR uses the installed Xberg Tesseract backend. `ocr status`, `ocr doctor`, `ocr models list`, `ocr models verify` and `ocr test` expose readiness and receipts. Model downloads are not automatic.
If another OMP plugin fails during automatic discovery, use `node scripts/omp-documenter-host.mjs` to load Documenter with automatic extensions disabled. This does not uninstall or modify other plugins.

The roadmap adapters are available as deterministic local tooling. Use `node scripts/optional-capabilities.mjs graph|merge|index|search-indexed`, `node scripts/renderer-check.mjs`, `node scripts/verify-examples.mjs`, and `node scripts/omp-host-matrix.mjs` with explicit JSON inputs or paths. Indexed lexical search reports corpus invalidation; semantic search remains disabled without a measured backend. Renderer detection does not claim a renderer build until the project's command is explicitly run.

## What a passing check means

A passing mechanical check means the implemented integrity conditions passed. It does **not** establish that an agent interpreted every function correctly, that every language symbol was discovered, that an example was executed, or that the project is secure. Those distinctions must remain visible in the generated documentation.
