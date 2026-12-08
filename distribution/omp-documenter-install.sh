#!/usr/bin/env bash
set -euo pipefail

VERSION='2.1.5'
PACKAGE='omp-documenter'
DEFAULT_BASE_URL="https://github.com/Geeboh/SCRIBE/releases/download/v2.1.5-revised.2"
BASE_URL="${SCRIBE_RELEASE_BASE_URL:-${DOCUMENTER_RELEASE_BASE_URL:-$DEFAULT_BASE_URL}}"
RELEASE_SHA256='134d7c04584f462784418cbbbd9bc997ce1b7e870e73e27264024414663a7141'
DEFAULT_DIR="${HOME}/.local/share/omp-documenter"
BACKUP_ROOT="${HOME}/.local/share/scribe-install-backups"
LEGACY_VERSIONS=("$VERSION" '2.1.4' '2.1.3' '2.1.2' '2.1.1' '2.1.0' '2.0.3' '2.0.2' '2.0.1')
LEGACY_DIRS=()
for version in "${LEGACY_VERSIONS[@]}"; do
  LEGACY_DIRS+=("${HOME}/.local/share/${PACKAGE}-${version}")
done
DEST="$DEFAULT_DIR"
FRESH=0
UPDATE=0

usage() {
  cat <<'EOF'
Usage: omp-documenter-install.sh [--update|--fresh] [--dir PATH]

SCRIBE (Source-grounded Code Reference & Intelligent Bookkeeping Engine).
Your code tells the story. SCRIBE makes it readable.
Installs or updates the compatibility package `omp-documenter` in
`~/.local/share/omp-documenter`. It migrates owned versioned installs, refuses
unmanaged paths, approves only four pinned Tree-sitter native install scripts,
rebuilds them, and links the package to the user OMP profile.
Set SCRIBE_RELEASE_BASE_URL or the legacy DOCUMENTER_RELEASE_BASE_URL to override the release base URL.
EOF
}

while (($#)); do
  case "$1" in
    --dir)
      (($# >= 2)) || { echo '--dir requires a path' >&2; exit 2; }
      DEST=$2
      shift 2
      ;;
    --update)
      UPDATE=1
      shift
      ;;
    --fresh)
      [[ "$FRESH" == 0 ]] || { echo '--fresh specified more than once' >&2; exit 2; }
      FRESH=1
      shift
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
if [[ "$UPDATE" == 1 && "$FRESH" == 1 ]]; then
  echo '--update and --fresh are mutually exclusive' >&2
  exit 2
fi

command -v curl >/dev/null || { echo 'curl is required' >&2; exit 1; }
command -v node >/dev/null || { echo 'Node.js 26.13.1 or later is required' >&2; exit 1; }
command -v npm >/dev/null || { echo 'npm is required' >&2; exit 1; }
command -v omp >/dev/null || { echo 'OMP is required' >&2; exit 1; }
node -e 'const [major, minor, patch] = process.versions.node.split(".").map(Number); if (major < 26 || (major === 26 && (minor < 13 || (minor === 13 && patch < 1)))) process.exit(1)' || { echo 'Node.js 26.13.1 or later is required' >&2; exit 1; }

managed_marker() {
  [[ -f "$1/.omp-documenter-install.json" ]] || return 1
  node -e 'const p=require(process.argv[1]); const marker=require(process.argv[2]); if(p.name!=="omp-documenter" || marker.package!=="omp-documenter" || !["omp-documenter-install.sh","omp-documenter-installer"].includes(marker.managedBy) || marker.version!==p.version) process.exit(1)' "$1/package.json" "$1/.omp-documenter-install.json"
}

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

owned_package() {
  [[ -f "$1/package.json" ]] || return 1
  if managed_marker "$1"; then return 0; fi
  local expected
  expected=$(legacy_version "$1") || return 1
  node -e 'const p=require(process.argv[1]); if(p.name!=="omp-documenter" || p.version!==process.argv[2]) process.exit(1)' "$1/package.json" "$expected"
}

cleanup_owned_legacy() {
  local candidate
  for candidate in "${LEGACY_DIRS[@]}"; do
    [[ "$candidate" == "$LEGACY_SOURCE" || "$candidate" == "$DEST" ]] && continue
    if [[ -e "$candidate" ]] && owned_package "$candidate"; then
      rm -rf -- "$candidate"
      printf 'Removed verified obsolete installation: %s\n' "$candidate"
    fi
  done
}

if [[ -e "$DEST" ]] && ! owned_package "$DEST"; then
  echo "Refusing an unmanaged destination: $DEST" >&2
  exit 1
fi
LEGACY_SOURCE=''
if [[ "$DEST" == "$DEFAULT_DIR" && ! -e "$DEST" ]]; then
  for candidate in "${LEGACY_DIRS[@]}"; do
    if [[ -e "$candidate" ]]; then
      owned_package "$candidate" || { echo "Refusing unmanaged legacy installation: $candidate" >&2; exit 1; }
      LEGACY_SOURCE="$candidate"
      break
    fi
  done
fi

work=$(mktemp -d "${TMPDIR:-/tmp}/omp-documenter-install.XXXXXX")
staging="$DEST"
backup=''
upgrade=0
cleanup() {
  rm -rf -- "$work"
  if [[ -n "$staging" && "$staging" != "$DEST" && -e "$staging" ]]; then rm -rf -- "$staging"; fi
}
trap cleanup EXIT

if [[ "$FRESH" == 0 && ( -e "$DEST" || -n "$LEGACY_SOURCE" ) ]]; then
  [[ "$UPDATE" == 1 ]] || { echo "SCRIBE is already installed at ${LEGACY_SOURCE:-$DEST}. Use --update or --fresh." >&2; exit 2; }
  upgrade=1
fi
staging="${DEST}.staging.$$"

mkdir -p "$(dirname "$DEST")"
installer="$work/omp-documenter-${VERSION}-install.mjs"
checksum="$work/omp-documenter-${VERSION}-install.mjs.sha256"
curl -fsSL "$BASE_URL/omp-documenter-${VERSION}-install.mjs" -o "$installer"
if [[ "$BASE_URL" == "$DEFAULT_BASE_URL" ]]; then
  expected="$RELEASE_SHA256"
else
  curl -fsSL "$BASE_URL/omp-documenter-${VERSION}-install.mjs.sha256" -o "$checksum"
  expected=$(awk 'NR == 1 { print $1 }' "$checksum")
fi
actual=$(sha256sum "$installer" | awk '{ print $1 }')
[[ -n "$expected" && "$actual" == "$expected" ]] || { echo 'SCRIBE installer checksum mismatch.' >&2; exit 1; }

node "$installer" "$staging"
cd "$staging"
npm ci --omit=dev --ignore-scripts
npm install-scripts approve \
  tree-sitter@0.21.1 \
  tree-sitter-javascript@0.23.1 \
  tree-sitter-python@0.23.3 \
  tree-sitter-typescript@0.23.2 \
  --allow-scripts-pin
npm rebuild tree-sitter tree-sitter-javascript tree-sitter-python tree-sitter-typescript
printf '{"schemaVersion":1,"package":"%s","version":"%s","managedBy":"omp-documenter-install.sh"}\n' "$PACKAGE" "$VERSION" > "$staging/.omp-documenter-install.json"

old="$DEST"
if [[ -n "$LEGACY_SOURCE" ]]; then old="$LEGACY_SOURCE"; fi
if [[ -e "$old" ]]; then
  mkdir -p "$BACKUP_ROOT"
  backup="$BACKUP_ROOT/omp-documenter-${VERSION}-$(date +%s)-$$"
  mv "$old" "$backup"
fi
if ! mv "$staging" "$DEST"; then
  if [[ -n "$backup" ]]; then mv "$backup" "$old"; fi
  exit 1
fi
staging="$DEST"
if ! omp plugin link --scope=user "$DEST"; then
  echo 'SCRIBE plugin link failed; rolling back the staged installation.' >&2
  rm -rf -- "$DEST"
  if [[ -n "$backup" ]]; then
    mv "$backup" "$old"
    omp plugin link --scope=user "$old" >/dev/null 2>&1 || true
  fi
  exit 1
fi
if [[ "$upgrade" == 1 ]]; then
  cleanup_owned_legacy
  node -e 'const fs=require("node:fs");const [file,previous,backup]=process.argv.slice(1);fs.writeFileSync(file,JSON.stringify({schemaVersion:1,phase:"cleanup-complete",identity:"SCRIBE",previousPath:previous,rollbackBackup:backup,legacyCleanup:"verified-owned-only",projectStateRetention:"preserve",completedAt:new Date().toISOString()},null,2)+"\n",{mode:0o600})' "$DEST/.scribe-install-receipt.json" "${LEGACY_SOURCE:-$DEST}" "$backup"
fi

if [[ "$upgrade" == 1 ]]; then
  printf 'Updated SCRIBE %s at %s (omp-documenter package compatibility)\n' "$VERSION" "$DEST"
else
  printf 'Installed SCRIBE %s at %s (omp-documenter package compatibility)\n' "$VERSION" "$DEST"
fi
printf 'Run a new OMP session, then use /scribe status. /documenter remains compatible.\n'

