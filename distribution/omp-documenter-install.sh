#!/usr/bin/env bash
set -euo pipefail

VERSION='2.1.2'
PACKAGE='omp-documenter'
BASE_URL="${DOCUMENTER_RELEASE_BASE_URL:-https://github.com/Geeboh/omp-documenter/releases/download/v${VERSION}}"
DEFAULT_DIR="${HOME}/.local/share/omp-documenter"
LEGACY_DIRS=("${HOME}/.local/share/omp-documenter-${VERSION}" "${HOME}/.local/share/omp-documenter-2.1.1" "${HOME}/.local/share/omp-documenter-2.1.0" "${HOME}/.local/share/omp-documenter-2.0.3" "${HOME}/.local/share/omp-documenter-2.0.2" "${HOME}/.local/share/omp-documenter-2.0.1")
DEST="$DEFAULT_DIR"
FRESH=0
UPDATE=0

usage() {
  cat <<'EOF'
Usage: omp-documenter-install.sh [--update|--fresh] [--dir PATH]

Installs or updates OMP Documenter in the stable user directory
`~/.local/share/omp-documenter`. It migrates owned versioned installs,
refuses unmanaged paths, approves only four pinned Tree-sitter native install
scripts, rebuilds them, and links the package to the user OMP profile.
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
command -v node >/dev/null || { echo 'Node.js 22 or later is required' >&2; exit 1; }
command -v npm >/dev/null || { echo 'npm is required' >&2; exit 1; }
command -v omp >/dev/null || { echo 'OMP is required' >&2; exit 1; }
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' || { echo 'Node.js 22 or later is required' >&2; exit 1; }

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
  [[ "$UPDATE" == 1 ]] || { echo "OMP Documenter is already installed at ${LEGACY_SOURCE:-$DEST}. Use --update or --fresh." >&2; exit 2; }
  upgrade=1
  staging="${DEST}.staging.$$"
elif [[ -e "$DEST" ]]; then
  omp plugin uninstall "$PACKAGE" --scope=user >/dev/null 2>&1 || true
  rm -rf -- "$DEST"
fi

mkdir -p "$(dirname "$DEST")"
installer="$work/omp-documenter-${VERSION}-install.mjs"
checksum="$work/omp-documenter-${VERSION}-install.mjs.sha256"
curl -fsSL "$BASE_URL/omp-documenter-${VERSION}-install.mjs" -o "$installer"
curl -fsSL "$BASE_URL/omp-documenter-${VERSION}-install.mjs.sha256" -o "$checksum"
expected=$(awk 'NR == 1 { print $1 }' "$checksum")
actual=$(sha256sum "$installer" | awk '{ print $1 }')
[[ -n "$expected" && "$actual" == "$expected" ]] || { echo 'Installer checksum mismatch.' >&2; exit 1; }

node "$installer" "$staging"
cd "$staging"
npm install --omit=dev --ignore-scripts
npm install-scripts approve \
  tree-sitter@0.21.1 \
  tree-sitter-javascript@0.23.1 \
  tree-sitter-python@0.23.3 \
  tree-sitter-typescript@0.23.2 \
  --allow-scripts-pin
npm rebuild tree-sitter tree-sitter-javascript tree-sitter-python tree-sitter-typescript
printf '{"schemaVersion":1,"package":"%s","version":"%s","managedBy":"omp-documenter-install.sh"}\n' "$PACKAGE" "$VERSION" > "$staging/.omp-documenter-install.json"

if [[ "$upgrade" == 1 ]]; then
  cd /
  old="$DEST"
  if [[ -n "$LEGACY_SOURCE" ]]; then old="$LEGACY_SOURCE"; fi
  backup="${old}.backup.$$"
  mv "$old" "$backup"
  mv "$staging" "$DEST"
  staging="$DEST"
  if ! omp plugin link --scope=user "$DEST"; then
    rm -rf -- "$DEST"
    mv "$backup" "$old"
    omp plugin link --scope=user "$old" >/dev/null 2>&1 || true
    exit 1
  fi
  rm -rf -- "$backup"
else
  omp plugin link --scope=user "$DEST"
fi

if [[ "$upgrade" == 1 ]]; then
  printf 'Updated OMP Documenter %s at %s\n' "$VERSION" "$DEST"
else
  printf 'Installed OMP Documenter %s at %s\n' "$VERSION" "$DEST"
fi
printf 'Run a new OMP session, then use /documenter status.\n'
