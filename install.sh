#!/bin/sh
#
# Cerberus installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/leodudedev/cerberus-term/main/install.sh | sh
#
# Downloading with curl skips the Gatekeeper quarantine a browser attaches, so
# the app opens on the first double click without `xattr -cr` — which is the
# whole reason this script exists while the builds stay unsigned.
#
# Options (after `sh -s --` when piping):
#   --version X.Y.Z      install a specific release instead of the latest
#   --download-only DIR  download and verify into DIR, install nothing
#   --from DIR           install what --download-only left in DIR (macOS only)
#   --no-sudo            fail instead of asking for elevated rights
#   --help
#
# The middle three are what the app's own updater runs (src/main/updater.ts).
#
set -eu

REPO="leodudedev/cerberus-term"
RELEASES="https://github.com/${REPO}/releases"
MAC_DIR="/Applications"
MAC_APP="${MAC_DIR}/Cerberus.app"
LINUX_DIR="${HOME}/.local/share/cerberus-term"
LINUX_BIN="${HOME}/.local/bin"
VERSION=""
DOWNLOAD_DIR=""
FROM_DIR=""
NO_SUDO=""

# ---------------------------------------------------------------- helpers ---

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

need() {
  command -v "$1" >/dev/null 2>&1 || die "\`$1\` is required but not installed."
}

usage() {
  cat <<'EOF'
Cerberus installer

  install.sh [--version X.Y.Z] [--download-only DIR | --from DIR] [--no-sudo]

  --version X.Y.Z      install that release instead of the latest
  --download-only DIR  download and verify into DIR, install nothing
  --from DIR           install what --download-only left in DIR (macOS only)
  --no-sudo            fail instead of asking for elevated rights
  --help               this text
EOF
}

# sha256 of a file, whichever tool this box has.
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

# ------------------------------------------------------------------- args ---

while [ $# -gt 0 ]; do
  case "$1" in
    --version)
      [ $# -ge 2 ] || die "--version needs a value"
      VERSION="${2#v}"
      shift 2
      ;;
    --version=*)
      VERSION="${1#--version=}"
      VERSION="${VERSION#v}"
      shift
      ;;
    --download-only)
      [ -n "${2:-}" ] || die "--download-only needs a directory"
      DOWNLOAD_DIR="$2"
      shift 2
      ;;
    --from)
      [ -n "${2:-}" ] || die "--from needs a directory"
      FROM_DIR="$2"
      shift 2
      ;;
    --no-sudo) NO_SUDO=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
done

[ -z "$DOWNLOAD_DIR" ] || [ -z "$FROM_DIR" ] ||
  die "--download-only and --from can't be combined."

[ -n "$FROM_DIR" ] || need curl
command -v sha256sum >/dev/null 2>&1 || need shasum

if [ -n "$VERSION" ]; then
  BASE="${RELEASES}/download/v${VERSION}"
else
  BASE="${RELEASES}/latest/download"
fi

# ------------------------------------------------------ platform + assets ---

OS="$(uname -s)"
MACHINE="$(uname -m)"

case "$OS" in
  Darwin)
    case "$MACHINE" in
      arm64) ASSET="Cerberus-mac-arm64.zip" ;;
      x86_64)
        die "Intel Macs aren't built yet — only Apple Silicon. Follow
       https://github.com/${REPO}/issues if you need an x64 build."
        ;;
      *) die "unsupported macOS architecture: $MACHINE" ;;
    esac
    SUMS="SHA256SUMS-macOS.txt"
    ;;
  Linux)
    case "$MACHINE" in
      x86_64|amd64) ASSET="Cerberus-linux-x86_64.AppImage" ;;
      *)
        die "only x86_64 Linux is built today (this box is $MACHINE)."
        ;;
    esac
    SUMS="SHA256SUMS-Linux.txt"
    ;;
  *)
    die "unsupported platform: $OS — Windows has an installer on the releases page."
    ;;
esac

[ -z "$FROM_DIR" ] || [ "$OS" = "Darwin" ] || die "--from is only supported on macOS."

# Replacing a bundle under a running app leaves it in a half-swapped state.
#
# --download-only replaces nothing, and the app runs it while open, so it skips
# both checks.
#
# Only our own panes export CERBERUS_PANE_ID, so it settles the most likely case
# — someone updating from a pane of the very app being replaced — before any
# process list is involved, and can say something more useful than "it's open".
if [ -z "$DOWNLOAD_DIR" ] && [ -n "${CERBERUS_PANE_ID:-}" ]; then
  die "this shell is a Cerberus pane, so the app being replaced is the one
       hosting it. Quit Cerberus and re-run from Terminal (or any terminal
       outside the app)."
fi

# `pgrep -f` is the obvious check here and the wrong one: it excludes its own
# ancestors unless given -a, which macOS has and Linux spells differently, so
# run from a pane it silently never sees the app it is looking for. Reading ps
# into a variable behaves the same on both, and a case pattern can't match the
# way a `ps | grep` pipeline matches its own grep.
PROCS=""
[ -n "$DOWNLOAD_DIR" ] || PROCS="$(ps -Ao args= 2>/dev/null || true)"
case "$PROCS" in
  *"/Cerberus.app/Contents/MacOS/Cerberus"* | *"Cerberus.AppImage"*)
    die "Cerberus is running — quit it first, then re-run this script."
    ;;
esac

# --------------------------------------------------------------- download ---

TMP="$(mktemp -d)"
SWAP=""
SUDO=""

# Runs on every way out. The swap below is two renames, and dying between them
# would leave no app at all: whenever the old bundle is set aside and nothing
# has taken its place, it goes back. Decided from what is on disk rather than
# from a flag, so it holds wherever a signal lands.
cleanup() {
  trap '' HUP INT TERM
  rm -rf "$TMP" || true
  [ -n "$SWAP" ] || return 0
  # $SUDO on the test as well: mktemp's directory is private to its owner, and
  # an old.app we can't see would be deleted a few lines down.
  if $SUDO test -e "${SWAP}/old.app" && [ ! -e "$MAC_APP" ]; then
    if $SUDO mv "${SWAP}/old.app" "$MAC_APP"; then
      say "→ previous version restored" >&2
    else
      # The only copy left: never delete it.
      say "error: couldn't restore the previous version — it is in ${SWAP}/old.app" >&2
      return 0
    fi
  fi
  $SUDO rm -rf "$SWAP" || say "note: couldn't remove ${SWAP} — delete it by hand." >&2
}
trap cleanup EXIT
# A signal trap that only cleaned up would let the script carry on afterwards.
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Where the archive and its checksums are: a fresh temp dir, or the caller's.
SRC="${FROM_DIR:-${DOWNLOAD_DIR:-$TMP}}"

if [ -z "$FROM_DIR" ]; then
  # Nobody is watching a --download-only to press Ctrl-C on a stalled one.
  STALL=""
  if [ -n "$DOWNLOAD_DIR" ]; then
    mkdir -p "$DOWNLOAD_DIR"
    STALL="--connect-timeout 30 --speed-limit 1024 --speed-time 60"
  fi

  say "→ downloading ${ASSET}"
  # shellcheck disable=SC2086 # a list of flags, split on purpose
  curl -fSL --progress-bar $STALL -o "${SRC}/${ASSET}" "${BASE}/${ASSET}" ||
    die "download failed — check that ${BASE}/${ASSET} exists."

  # shellcheck disable=SC2086
  curl -fsSL $STALL -o "${SRC}/${SUMS}" "${BASE}/${SUMS}" ||
    die "no ${SUMS} on that release. Releases before v0.14.0 don't publish
       checksums; install those from the releases page instead."
fi

# With --from too: the files sat on disk since they were first checked.
say "→ verifying checksum"
[ -f "${SRC}/${ASSET}" ] && [ -f "${SRC}/${SUMS}" ] ||
  die "${SRC} doesn't hold ${ASSET} and ${SUMS}."

EXPECTED="$(awk -v f="$ASSET" '$2 == f || $2 == "*" f { print $1; exit }' "${SRC}/${SUMS}")"
[ -n "$EXPECTED" ] || die "${ASSET} is not listed in ${SUMS}."

ACTUAL="$(sha256_of "${SRC}/${ASSET}")"
[ "$EXPECTED" = "$ACTUAL" ] || die "checksum mismatch for ${ASSET}
       expected ${EXPECTED}
       got      ${ACTUAL}"

if [ -n "$DOWNLOAD_DIR" ]; then
  say "→ ready in ${DOWNLOAD_DIR}"
  exit 0
fi

# ---------------------------------------------------------------- install ---

if [ "$OS" = "Darwin" ]; then
  # /Applications is group-writable for admins, so this is usually silent; a
  # non-admin account (or an app owned by someone else) falls back to sudo.
  if [ ! -w "$MAC_DIR" ] || { [ -e "$MAC_APP" ] && [ ! -w "$MAC_APP" ]; }; then
    [ -z "$NO_SUDO" ] || die "${MAC_DIR} isn't writable without elevated rights."
    command -v sudo >/dev/null 2>&1 || die "/Applications isn't writable and sudo isn't available."
    say "→ /Applications needs elevated rights"
    SUDO="sudo"
  fi

  say "→ extracting"
  mkdir -p "${TMP}/x"
  ditto -x -k "${SRC}/${ASSET}" "${TMP}/x"
  [ -x "${TMP}/x/Cerberus.app/Contents/MacOS/Cerberus" ] || die "unexpected archive layout in ${ASSET}."

  say "→ installing to ${MAC_APP}"
  # The slow and fallible part — a copy, when the temp dir is on another volume —
  # happens beside the installed app, while it is still in place. What's left is
  # two renames within one directory.
  SWAP="$($SUDO mktemp -d "${MAC_DIR}/.cerberus-install.XXXXXX")"
  $SUDO mv "${TMP}/x/Cerberus.app" "${SWAP}/new.app"
  # Belt and braces: curl doesn't set com.apple.quarantine, but a proxy or a
  # re-download by other means might have.
  $SUDO xattr -cr "${SWAP}/new.app" 2>/dev/null || true
  if [ -e "$MAC_APP" ] || [ -L "$MAC_APP" ]; then
    $SUDO mv "$MAC_APP" "${SWAP}/old.app"
  fi
  $SUDO mv "${SWAP}/new.app" "$MAC_APP"

  say ""
  say "Cerberus installed. Open it from Launchpad, Spotlight, or:"
  say "  open -a Cerberus"
else
  say "→ installing to ${LINUX_DIR}"
  mkdir -p "$LINUX_DIR" "$LINUX_BIN" \
    "${HOME}/.local/share/applications" \
    "${HOME}/.local/share/icons/hicolor/512x512/apps"

  install -m 755 "${SRC}/${ASSET}" "${LINUX_DIR}/Cerberus.AppImage"
  ln -sf "${LINUX_DIR}/Cerberus.AppImage" "${LINUX_BIN}/cerberus"

  curl -fsSL -o "${HOME}/.local/share/icons/hicolor/512x512/apps/cerberus.png" \
    "https://raw.githubusercontent.com/${REPO}/main/build/icon.png" || true

  cat > "${HOME}/.local/share/applications/cerberus.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Cerberus
Comment=GUI terminal multiplexer with remote control
Exec=${LINUX_DIR}/Cerberus.AppImage %U
Icon=cerberus
Terminal=false
Categories=Development;Utility;
StartupWMClass=Cerberus
EOF

  command -v update-desktop-database >/dev/null 2>&1 &&
    update-desktop-database "${HOME}/.local/share/applications" >/dev/null 2>&1 || true

  say ""
  say "Cerberus installed. Launch it from your app menu, or:"
  say "  cerberus"

  case ":${PATH}:" in
    *":${LINUX_BIN}:"*) ;;
    *) say ""
       say "note: ${LINUX_BIN} isn't in your PATH — add it to use \`cerberus\`." ;;
  esac
fi

say ""
say "Re-run this script any time to update. To uninstall:"
if [ "$OS" = "Darwin" ]; then
  say "  rm -rf ${MAC_APP} ~/.cerberus-term"
else
  say "  rm -rf ${LINUX_DIR} ${LINUX_BIN}/cerberus ~/.cerberus-term"
  say "  rm -f ~/.local/share/applications/cerberus.desktop"
fi
