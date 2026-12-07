#!/usr/bin/env bash
set -euo pipefail

VERSION='2.1.2'
PACKAGE='omp-documenter'
DEFAULT_DIR="${HOME}/.local/share/omp-documenter"
LEGACY_DIRS=("${HOME}/.local/share/omp-documenter-${VERSION}" "${HOME}/.local/share/omp-documenter-2.1.1" "${HOME}/.local/share/omp-documenter-2.1.0" "${HOME}/.local/share/omp-documenter-2.0.3" "${HOME}/.local/share/omp-documenter-2.0.2" "${HOME}/.local/share/omp-documenter-2.0.1")
CUSTOM_DIR=0

usage() {
  cat <<'EOF'
Usage: omp-documenter-uninstall.sh [--dir PATH]

Uninstalls SCRIBE through the compatibility package `omp-documenter` and removes
only an owned stable or legacy installation directory. Project `.scribe` state
and retained `.documenter` history remain unchanged.
EOF
}

while (($#)); do
  case "$1" in
    --dir)
      (($# >= 2)) || { echo '--dir requires a path' >&2; exit 2; }
      DEST=$2
      CUSTOM_DIR=1
      shift 2
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

command -v node >/dev/null || { echo 'Node.js is required' >&2; exit 1; }
command -v omp >/dev/null || { echo 'OMP is required' >&2; exit 1; }

if [[ "$CUSTOM_DIR" == 0 && ! -e "$DEST" ]]; then
  for candidate in "${LEGACY_DIRS[@]}"; do
    if [[ -e "$candidate" ]]; then
      DEST="$candidate"
      break
    fi
  done
fi

if [[ ! -e "$DEST" ]]; then
  printf 'Not installed: %s\n' "$DEST"
  exit 0
fi
if [[ ! -f "$DEST/package.json" ]]; then
  echo "SCRIBE: Refusing an unmanaged destination: $DEST" >&2
  exit 1
fi
legacy_version() {
  local candidate
  for candidate in "${LEGACY_DIRS[@]}"; do
    if [[ "$1" == "$candidate" ]]; then
      basename "$candidate" | sed 's/^omp-documenter-//'
      return 0
    fi
  done
  return 1
}
installed_version=''
if [[ -f "$DEST/.omp-documenter-install.json" ]]; then
  installed_version=$(node -e 'const p=require(process.argv[1]); const marker=require(process.argv[2]); if(p.name!=="omp-documenter" || marker.package!=="omp-documenter" || !["omp-documenter-install.sh","omp-documenter-installer"].includes(marker.managedBy) || marker.version!==p.version) process.exit(1); process.stdout.write(p.version)' "$DEST/package.json" "$DEST/.omp-documenter-install.json") || {
    echo "SCRIBE: Refusing an unmanaged destination: $DEST" >&2
    exit 1
  }
else
  expected=$(legacy_version "$DEST") || {
    echo "SCRIBE: Refusing an unmanaged destination: $DEST" >&2
    exit 1
  }
  installed_version=$(node -e 'const p=require(process.argv[1]); if(p.name!=="omp-documenter" || p.version!==process.argv[2]) process.exit(1); process.stdout.write(p.version)' "$DEST/package.json" "$expected") || {
    echo "Refusing an unmanaged destination: $DEST" >&2
    exit 1
  }
fi

omp plugin uninstall "$PACKAGE" --scope=user >/dev/null 2>&1 || true
rm -rf -- "$DEST"
printf 'Uninstalled SCRIBE %s from %s (omp-documenter package compatibility)\n' "$installed_version" "$DEST"
printf 'Project .scribe state and retained .documenter history were not changed.\n'
