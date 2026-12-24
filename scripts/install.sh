#!/usr/bin/env bash
# Installs Crewfloor on this computer, or updates it when it is already there (#165):
#
#   curl -fsSL https://oguzalp.github.io/crewfloor/install.sh | bash
#
# Options (after `bash -s --`): --version 1.2.0, --no-start.
# It needs Docker and Git, never uses sudo, and writes only to ~/.crewfloor, ~/.local/bin/crewfloor
# and (for new projects) ~/Projects.
#
# ASCII only: the Bash 3.2 of macOS reads the first byte of a character such as an ellipsis as part of
# the variable name before it.
set -euo pipefail

NODE_VERSION=22.24.0 # Used only when this computer has no suitable Node.
REPO="${CREWFLOOR_REPO:-https://github.com/oguzalp/crewfloor.git}"
HOME_DIR="${CREWFLOOR_HOME:-$HOME/.crewfloor}"
APP="$HOME_DIR/app"
export GIT_TERMINAL_PROMPT=0

say() { printf '%s\n' "$*"; }
fail() {
  printf '\nCrewfloor was not installed: %s\n' "$*" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }

check_requirements() {
  case "$(uname -s)" in
    Darwin | Linux) ;;
    *) fail "this system is not supported. On Windows, install WSL2 (https://learn.microsoft.com/windows/wsl/install) and run the command inside it." ;;
  esac
  has curl || fail "curl is missing. Install it and run this again."
  # On a Mac without developer tools, /usr/bin/git only opens an install dialog.
  if ! git --version >/dev/null 2>&1; then
    if [ "$(uname -s)" = Darwin ]; then fail "Git is missing. Run: xcode-select --install"; fi
    fail "Git is missing. See https://git-scm.com/downloads"
  fi
  has docker || fail "Docker is missing. Get it from https://docs.docker.com/get-docker/, start it, and run this again."
  docker compose version >/dev/null 2>&1 || fail "Docker Compose is missing. See https://docs.docker.com/compose/install/"
  docker info >/dev/null 2>&1 || fail "Docker is not running, or you may not use it. Start Docker Desktop (on Linux: the docker service, with your user in the docker group) and run this again."
}

node_ok() {
  "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 12) ? 0 : 1)' >/dev/null 2>&1
}

# Sets NODE to a Node 22.12+ that has npx beside it: this computer's own, or a private copy.
find_node() {
  local system
  system="$(command -v node || true)"
  if [ -n "$system" ] && node_ok "$system"; then
    system="$("$system" -p process.execPath)"
    if [ -x "$(dirname "$system")/npx" ]; then
      NODE="$system"
      return
    fi
  fi
  NODE="$HOME_DIR/node/bin/node"
  if [ -x "$NODE" ] && node_ok "$NODE"; then return; fi
  download_node
}

download_node() {
  local platform sha name tmp actual
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) platform=darwin-arm64 sha=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b ;;
    Darwin-x86_64) platform=darwin-x64 sha=c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741 ;;
    Linux-aarch64 | Linux-arm64) platform=linux-arm64 sha=c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85 ;;
    Linux-x86_64) platform=linux-x64 sha=041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463 ;;
    *) fail "there is no Node download for this processor. Install Node 22.12 or newer and run this again." ;;
  esac
  say "Downloading Node $NODE_VERSION for Crewfloor..."
  name="node-v$NODE_VERSION-$platform"
  tmp="$(mktemp -d "$HOME_DIR/node.XXXXXX")"
  CLEANUP="$tmp"
  curl -fsSL -o "$tmp/node.tgz" "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.gz" || fail "Node could not be downloaded."
  if has sha256sum; then actual="$(sha256sum "$tmp/node.tgz")"; else actual="$(shasum -a 256 "$tmp/node.tgz")"; fi
  [ "${actual%% *}" = "$sha" ] || fail "the Node download does not match its checksum."
  tar -xzf "$tmp/node.tgz" -C "$tmp"
  "$tmp/$name/bin/node" --version >/dev/null 2>&1 || fail "Node does not run on this system. Install Node 22.12 or newer and run this again."
  rm -rf "$HOME_DIR/node"
  mv "$tmp/$name" "$HOME_DIR/node"
  rm -rf "$tmp"
}

newest_release() {
  git ls-remote --tags --refs "$REPO" 'v*' | sed -n 's|.*refs/tags/v\([0-9]*\.[0-9]*\.[0-9]*\)$|\1|p' |
    sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1
}

# Cloned aside and renamed, so a stopped download never looks like an install.
download_app() {
  local tmp
  say "Downloading Crewfloor $VERSION..."
  tmp="$(mktemp -d "$HOME_DIR/app.XXXXXX")"
  CLEANUP="$tmp"
  git -c advice.detachedHead=false clone --quiet --depth 1 --branch "v$VERSION" "$REPO" "$tmp/app" || fail "release $VERSION could not be downloaded."
  [ -f "$tmp/app/scripts/crewfloor.mjs" ] || fail "release $VERSION is older than this installer. Choose a newer one."
  mv "$tmp/app" "$APP"
  rm -rf "$tmp"
}

main() {
  local start_flag="" wanted="" installed
  CLEANUP=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --no-start) start_flag=--no-start ;;
      --version)
        [ $# -gt 1 ] || fail "--version needs a number, for example --version 1.2.0"
        wanted="${2#v}"
        [[ "$wanted" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "\"$2\" is not a release version, for example 1.2.0"
        shift
        ;;
      *) fail "unknown option $1" ;;
    esac
    shift
  done
  check_requirements
  mkdir -p "$HOME_DIR"
  trap '[ -z "$CLEANUP" ] || rm -rf "$CLEANUP"' EXIT
  find_node
  PATH="$(dirname "$NODE"):$PATH"
  export PATH

  if [ -e "$APP" ]; then
    # Repair at the version that is there, then let the command itself update it.
    installed="$("$NODE" "$APP/scripts/crewfloor.mjs" version)" || fail "$APP exists but is not a Crewfloor install. Move it and run this again."
    case "$installed" in v[0-9]*.[0-9]*.[0-9]*) ;; *) fail "$APP is not an installed release. Move it and run this again." ;; esac
    "$NODE" "$APP/scripts/crewfloor.mjs" finish-install --version "$installed" --no-start
    "$NODE" "$APP/scripts/crewfloor.mjs" update ${wanted:+--version "$wanted"} $start_flag
    [ -n "$start_flag" ] || "$NODE" "$APP/scripts/crewfloor.mjs" start
    return
  fi
  VERSION="${wanted:-$(newest_release)}" || fail "GitHub could not be reached."
  [ -n "$VERSION" ] || fail "no release was found."
  download_app
  "$NODE" "$APP/scripts/crewfloor.mjs" finish-install --version "$VERSION" $start_flag
}

# Last line on purpose: a download that stops halfway runs nothing.
main "$@"
