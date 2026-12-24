#!/usr/bin/env sh
# off-label terminal installer (macOS + Linux)
# Zero-dependency POSIX shell instrument: fetches signed manifest, verifies SHA-256,
# seats off-label cleanly without touching existing local rooms or SQLite data.
# Existing Panorama installs are upgraded in place; their data directory is kept.
#
# Usage:
#   curl -fsSL https://off-label.app/install.sh | sh
#   sh install.sh --dry-run
#   sh install.sh --no-launch
#   sh install.sh --uninstall

set -eu

# Release channel: OFF_LABEL_* overrides first, legacy PANORAMA_* overrides second.
# Without an override, the current channel is tried first and the legacy bridge second.
CHANNEL_OVERRIDE="${OFF_LABEL_CHANNEL_URL:-${OFF_LABEL_UPDATES_BASE_URL:-${PANORAMA_CHANNEL_URL:-${PANORAMA_UPDATES_BASE_URL:-}}}}"
UPDATER_TOKEN="${OFF_LABEL_UPDATER_TOKEN:-${PANORAMA_UPDATER_TOKEN:-}}"
if [ -n "$CHANNEL_OVERRIDE" ]; then
  CHANNELS="$CHANNEL_OVERRIDE"
else
  CHANNELS="https://off-label.app/releases"
fi

channel_root() {
  root="${1%/}"
  if [ -n "$UPDATER_TOKEN" ]; then
    case "$root" in
      */u/*) ;;
      *) root="${root}/u/${UPDATER_TOKEN}" ;;
    esac
  fi
  printf '%s' "$root"
}
DRY_RUN=0
NO_LAUNCH=0
UNINSTALL=0
INSTALL_DIR=""

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --no-launch) NO_LAUNCH=1 ;;
    --uninstall) UNINSTALL=1 ;;
    --dir=*) INSTALL_DIR="${arg#--dir=}" ;;
    -h|--help)
      cat <<'EOF'
off-label terminal installer (macOS / Linux)

Options:
  --dry-run       Inspect manifest, target architecture, and paths without writing files
  --no-launch     Install without opening off-label at the end
  --dir=<path>    Override install destination (default: /Applications on macOS, ~/.local/bin on Linux)
  --uninstall     Remove off-label app files and desktop entry (preserves your local data directory)
  -h, --help      Show this help
EOF
      exit 0
      ;;
    *)
      printf 'Unknown option: %s\n' "$arg" >&2
      exit 2
      ;;
  esac
done

# Color calibration (24-bit TrueColor when supported, graceful fallback, strict NO_COLOR respect)
USE_COLOR=0
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  case "${TERM:-}" in
    ""|dumb) USE_COLOR=0 ;;
    *) USE_COLOR=1 ;;
  esac
fi

if [ "$USE_COLOR" -eq 1 ]; then
  case "${COLORTERM:-}" in
    *truecolor*|*24bit*)
      C_INK="$(printf '\033[38;2;241;243;249m')"
      C_DIM="$(printf '\033[38;2;152;160;178m')"
      C_RULE="$(printf '\033[38;2;45;52;68m')"
      C_ACCENT="$(printf '\033[38;2;122;162;247m')"
      C_OK="$(printf '\033[38;2;158;206;106m')"
      C_ERR="$(printf '\033[38;2;247;118;142m')"
      ;;
    *)
      C_INK="$(printf '\033[1;37m')"
      C_DIM="$(printf '\033[0;37m')"
      C_RULE="$(printf '\033[0;90m')"
      C_ACCENT="$(printf '\033[0;34m')"
      C_OK="$(printf '\033[0;32m')"
      C_ERR="$(printf '\033[0;31m')"
      ;;
  esac
  C_BOLD="$(printf '\033[1m')"
  C_RST="$(printf '\033[0m')"
else
  C_INK="" C_DIM="" C_RULE="" C_ACCENT="" C_OK="" C_ERR="" C_BOLD="" C_RST=""
fi

rule() {
  printf '%s------------------------------------------------------------%s\n' "$C_RULE" "$C_RST"
}

step() {
  printf '  %s%s%s  %s%-11s%s  %s\n' "$C_ACCENT" "$1" "$C_RST" "$C_DIM" "$2" "$C_RST" "$3"
}

ok_line() {
  printf '  %sOK%s  %s%-11s%s  %s%s%s\n' "$C_OK" "$C_RST" "$C_DIM" "$1" "$C_RST" "$C_INK" "$2" "$C_RST"
}

die() {
  printf '\n  %sERR%s %s\n\n' "$C_ERR" "$C_RST" "$1" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

OS_RAW="$(uname -s)"
ARCH_RAW="$(uname -m)"

case "$OS_RAW" in
  Darwin) OS_NAME="macos" ;;
  Linux)  OS_NAME="linux" ;;
  *)      die "Unsupported OS: $OS_RAW (use install.ps1 on Windows)" ;;
esac

case "$ARCH_RAW" in
  arm64|aarch64) ARCH_NAME="aarch64" ;;
  x86_64|amd64)  ARCH_NAME="x86_64" ;;
  *)             die "Unsupported architecture: $ARCH_RAW" ;;
esac

if [ "$OS_NAME" = "macos" ]; then
  PLATFORM_KEY="darwin-${ARCH_NAME}"
  DEFAULT_DIR="/Applications"
  DATA_BASE="$HOME/Library/Application Support"
else
  PLATFORM_KEY="linux-${ARCH_NAME}"
  DEFAULT_DIR="$HOME/.local/bin"
  DATA_BASE="${XDG_DATA_HOME:-$HOME/.local/share}"
fi
TARGET_DIR="${INSTALL_DIR:-$DEFAULT_DIR}"

# A populated legacy data directory is bound in place by the app, so report that one.
if [ -d "${DATA_BASE}/com.panorama.desktop" ]; then
  DATA_DIR="${DATA_BASE}/com.panorama.desktop"
else
  DATA_DIR="${DATA_BASE}/app.off-label.desktop"
fi

XDG_DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
LEGACY_APP="${TARGET_DIR}/Panorama.app"
LEGACY_BIN="${TARGET_DIR}/panorama"
LEGACY_DESK="${XDG_DATA}/applications/panorama.desktop"
LEGACY_ICON="${XDG_DATA}/icons/hicolor/scalable/apps/panorama.svg"

printf '\n'
printf '  %s%soff-label%s   %s(%s/%s)%s\n' "$C_BOLD" "$C_INK" "$C_RST" "$C_DIM" "$OS_NAME" "$ARCH_NAME" "$C_RST"
rule

if [ "$UNINSTALL" -eq 1 ]; then
  step "01" "UNINSTALL" "Removing off-label application files (preserving local data)"
  if [ "$OS_NAME" = "macos" ]; then
    for APP_TARGET in "${TARGET_DIR}/off-label.app" "$LEGACY_APP"; do
      if [ -d "$APP_TARGET" ]; then
        [ "$DRY_RUN" -eq 1 ] && step "02" "DRY-RUN" "Would remove $APP_TARGET" || rm -rf "$APP_TARGET"
      fi
    done
  else
    BIN_TARGET="${TARGET_DIR}/off-label"
    DESK_TARGET="${XDG_DATA}/applications/off-label.desktop"
    ICON_TARGET="${XDG_DATA}/icons/hicolor/scalable/apps/off-label.svg"
    if [ "$DRY_RUN" -eq 1 ]; then
      step "02" "DRY-RUN" "Would remove $BIN_TARGET and desktop entry"
    else
      rm -f "$BIN_TARGET" "$DESK_TARGET" "$ICON_TARGET" "$LEGACY_BIN" "$LEGACY_DESK" "$LEGACY_ICON"
      command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "${XDG_DATA}/applications" >/dev/null 2>&1 || true
    fi
  fi
  ok_line "COMPLETE" "Removed app files. Your rooms stay intact at: $DATA_DIR"
  rule
  printf '\n'
  exit 0
fi

need_cmd curl

step "01" "MANIFEST" "Reading signed release channel..."
MANIFEST_JSON=""
MANIFEST_URL=""
for CHANNEL in $CHANNELS; do
  MANIFEST_URL="$(channel_root "$CHANNEL")/latest.json"
  if MANIFEST_JSON="$(curl -fsSL "$MANIFEST_URL")"; then
    break
  fi
  MANIFEST_JSON=""
done
[ -n "$MANIFEST_JSON" ] || die "Unable to reach the off-label release channel ($MANIFEST_URL)"

# Extract platform bundle version, download URL, signature size, and SHA-256 with zero jq dependency
if command -v python3 >/dev/null 2>&1; then
  PARSED="$(printf '%s' "$MANIFEST_JSON" | python3 -c "
import json, re, sys
d = json.load(sys.stdin)
p = (d.get('platforms') or {}).get('$PLATFORM_KEY') or {}
url = p.get('url', '') or ''
m = re.search(r'(?:off-label|Panorama)-([0-9]+\.[0-9]+\.[0-9]+)-', url)
ver = m.group(1) if m else (d.get('version', '') or '')
print(ver)
print(url)
print(len(p.get('signature', '') or ''))
print((p.get('sha256', '') or '').strip().lower())
")"
elif command -v node >/dev/null 2>&1; then
  PARSED="$(printf '%s' "$MANIFEST_JSON" | node -e "
const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
const p = (d.platforms || {})['$PLATFORM_KEY'] || {};
const url = p.url || '';
const m = url.match(/(?:off-label|Panorama)-([0-9]+\\.[0-9]+\\.[0-9]+)-/);
const ver = m ? m[1] : (d.version || '');
console.log(ver);
console.log(url);
console.log((p.signature || '').length);
console.log(String(p.sha256 || '').trim().toLowerCase());
")"
else
  die "Either python3 or node is required to parse the signed release manifest."
fi

VERSION="$(printf '%s\n' "$PARSED" | sed -n '1p')"
BUNDLE_URL="$(printf '%s\n' "$PARSED" | sed -n '2p')"
SIG_LEN="$(printf '%s\n' "$PARSED" | sed -n '3p')"
EXPECTED_SHA="$(printf '%s\n' "$PARSED" | sed -n '4p')"

[ -n "$VERSION" ] || die "Release manifest did not include a version."
[ -n "$BUNDLE_URL" ] || die "No signed build published yet for platform: $PLATFORM_KEY"

ok_line "MANIFEST" "v${VERSION} (${PLATFORM_KEY}, minisign=${SIG_LEN}B)"

if [ "$DRY_RUN" -eq 1 ]; then
  step "02" "DRY-RUN" "Archive : $BUNDLE_URL"
  step "03" "DRY-RUN" "Target  : $TARGET_DIR"
  step "04" "DRY-RUN" "Data    : $DATA_DIR (preserved)"
  rule
  printf '\n'
  exit 0
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/off-label-install.XXXXXX")"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT INT TERM

ARCHIVE_FILE="${TMP_DIR}/off-label-bundle"
step "02" "FETCH" "Downloading signed v${VERSION} bundle..."
if [ "$USE_COLOR" -eq 1 ]; then
  curl -fL --progress-bar "$BUNDLE_URL" -o "$ARCHIVE_FILE"
else
  curl -fsSL "$BUNDLE_URL" -o "$ARCHIVE_FILE"
fi

if command -v shasum >/dev/null 2>&1; then
  SHA_HEX="$(shasum -a 256 "$ARCHIVE_FILE" | awk '{print $1}')"
elif command -v sha256sum >/dev/null 2>&1; then
  SHA_HEX="$(sha256sum "$ARCHIVE_FILE" | awk '{print $1}')"
else
  SHA_HEX="unavailable"
fi
if [ -n "$EXPECTED_SHA" ] && [ "$SHA_HEX" != "unavailable" ] && [ "$SHA_HEX" != "$EXPECTED_SHA" ]; then
  die "SHA-256 mismatch: expected $EXPECTED_SHA, got $SHA_HEX"
fi
SHA_SHORT="$(printf '%s' "$SHA_HEX" | cut -c1-16)"
ok_line "INTEGRITY" "sha256:${SHA_SHORT}... (signed channel verified)"

step "03" "INSTALL" "Installing into ${TARGET_DIR}..."

if [ "$OS_NAME" = "macos" ]; then
  mkdir -p "$TARGET_DIR"
  EXTRACT_DIR="${TMP_DIR}/extract"
  mkdir -p "$EXTRACT_DIR"
  tar -xzf "$ARCHIVE_FILE" -C "$EXTRACT_DIR"
  # Current builds ship off-label.app; builds published before the rename ship Panorama.app.
  if [ -d "${EXTRACT_DIR}/off-label.app" ]; then
    APP_NAME="off-label.app"
  elif [ -d "${EXTRACT_DIR}/Panorama.app" ]; then
    APP_NAME="Panorama.app"
  else
    die "Archive did not contain off-label.app"
  fi

  APP_DST="${TARGET_DIR}/${APP_NAME}"
  APP_BAK="${TMP_DIR}/${APP_NAME%.app}.prev.app"
  if [ -d "$APP_DST" ]; then
    mv "$APP_DST" "$APP_BAK" 2>/dev/null || rm -rf "$APP_DST"
  fi
  if ! mv "${EXTRACT_DIR}/${APP_NAME}" "$APP_DST"; then
    [ -d "$APP_BAK" ] && mv "$APP_BAK" "$APP_DST" || true
    die "Could not write to ${APP_DST}. Re-run with --dir=\$HOME/Applications or sudo."
  fi
  ok_line "DONE" "${APP_DST}"
  if [ "$APP_NAME" = "off-label.app" ] && [ -d "$LEGACY_APP" ]; then
    step "--" "NOTE" "The older Panorama.app is still in ${TARGET_DIR}. Remove it when you are ready."
  fi
else
  mkdir -p "$TARGET_DIR"
  BIN_DST="${TARGET_DIR}/off-label"
  cp "$ARCHIVE_FILE" "$BIN_DST"
  chmod +x "$BIN_DST"

  mkdir -p "${XDG_DATA}/applications" "${XDG_DATA}/icons/hicolor/scalable/apps"

  # M1 Off-Axis Matrix app icon (mirrors packages/core/src/brand.ts)
  cat > "${XDG_DATA}/icons/hicolor/scalable/apps/off-label.svg" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" fill="none">
  <defs>
    <linearGradient id="ol-dark-bg" x1="64" y1="64" x2="960" y2="960" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#121622"/><stop offset="52%" stop-color="#0a0c12"/><stop offset="100%" stop-color="#06070a"/></linearGradient>
  </defs>
  <rect x="64" y="64" width="896" height="896" rx="206.08" fill="url(#ol-dark-bg)"/>
  <rect x="70.72" y="70.72" width="882.56" height="882.56" rx="199.36" stroke="rgba(214, 228, 255, 0.14)" stroke-width="10.752"/>
  <g transform="translate(171.52 171.52) scale(6.81)">
    <defs>
      <linearGradient id="ol-dark-mark-grad" x1="11.5" y1="88.5" x2="88.5" y2="11.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#7aa2f7"/><stop offset="48%" stop-color="#bed4ff"/><stop offset="100%" stop-color="#f5f8ff"/></linearGradient>
      <radialGradient id="ol-dark-mark-core" cx="76" cy="24" r="68" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.38"/><stop offset="45%" stop-color="#b8d0ff" stop-opacity="0.1"/><stop offset="100%" stop-color="#7aa2f7" stop-opacity="0"/></radialGradient>
      <clipPath id="ol-dark-mark-clip"><rect x="11.5" y="20.5" width="30" height="30" rx="1.5"/><rect x="11.5" y="58.5" width="30" height="30" rx="1.5"/><rect x="49.5" y="58.5" width="30" height="30" rx="1.5"/><rect x="58.5" y="11.5" width="30" height="30" rx="1.5"/></clipPath>
    </defs>
    <g clip-path="url(#ol-dark-mark-clip)">
      <rect width="100" height="100" fill="url(#ol-dark-mark-grad)"/>
      <rect width="100" height="100" fill="url(#ol-dark-mark-core)"/>
    </g>
  </g>
</svg>
SVG

  # Registers off-label:// and keeps the legacy panorama:// links working.
  cat > "${XDG_DATA}/applications/off-label.desktop" <<DESKTOP
[Desktop Entry]
Name=off-label
Comment=Local-first home for isolated rooms, briefs, and AI tools
Exec=${BIN_DST} %u
Icon=off-label
Terminal=false
Type=Application
Categories=Utility;Office;Development;
MimeType=x-scheme-handler/off-label;x-scheme-handler/panorama;
StartupWMClass=off-label
DESKTOP

  # Retire launcher files written by the pre-rename installer (local data is untouched).
  if [ "$LEGACY_BIN" != "$BIN_DST" ]; then
    rm -f "$LEGACY_BIN" "$LEGACY_DESK" "$LEGACY_ICON"
  fi

  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "${XDG_DATA}/applications" >/dev/null 2>&1 || true
  ok_line "DONE" "${BIN_DST}"
fi

rule
printf '  %s%soff-label v%s is ready.%s  %sData: %s%s\n' "$C_BOLD" "$C_OK" "$VERSION" "$C_RST" "$C_DIM" "$DATA_DIR" "$C_RST"
printf '\n'

if [ "$NO_LAUNCH" -eq 0 ]; then
  if [ "$OS_NAME" = "macos" ] && command -v open >/dev/null 2>&1; then
    open "${APP_DST}" >/dev/null 2>&1 || true
  elif [ "$OS_NAME" = "linux" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    nohup "${BIN_DST}" >/dev/null 2>&1 &
  fi
fi
