#!/usr/bin/env bash
# Makes this computer a runner of a Crewfloor on another machine (#269), or repairs one. Settings >
# Runners shows the command with its values filled in:
#
#   curl -fsSL https://<crewfloor>/api/v1/runner/install.sh | sudo bash -s -- --url https://<crewfloor> --code <code>
#
# Linux: needs sudo and systemd. The runner gets a user of its own, `crewfloor`; with --own-user it
# runs as the person who called sudo. macOS: without sudo, as the person who runs it.
# It writes to ~/.crewfloor/remote of that user, the projects folder and the service's file. Programs
# that are already there are used, never replaced. The service's start.sh calls it with --update.
#
# ASCII only and no Bash 4: macOS has Bash 3.2 (see scripts/install.sh).
set -euo pipefail

NODE_VERSION=22.24.0 # Used only when the runner's user has no suitable Node.
SERVICE=crewfloor-runner
LABEL=com.crewfloor.runner

say() { printf '%s\n' "$*"; }
fail() {
  printf '\nThe runner was not %s: %s\n' "${GOAL:-set up}" "$*" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }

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

# Everything below up to `main` runs as the runner's user. HOME_DIR, URL and OWN come from `as_user`;
# the code comes on standard input, so it is in no process list.
set_paths() {
  HOME_DIR="$HOME/.crewfloor/remote"
  APP="$HOME_DIR/app"
  # A user made for the runner puts its own programs here.
  [ "$OWN" = yes ] || PATH="$HOME/.local/bin:$PATH"
  if [ -x "$HOME_DIR/node/bin/node" ]; then add_path "$HOME_DIR/node/bin"; fi
}

# Once only: an update starts from the PATH that the setup wrote.
add_path() {
  case ":$PATH:" in *":$1:"*) ;; *) PATH="$PATH:$1" ;; esac
}

env_value() { sed -n "s/^$1=//p" "$APP/.env" 2>/dev/null | tail -n 1; }

# The token goes to curl on standard input: arguments are visible to every user of the machine.
with_token() {
  printf 'header = "Authorization: Bearer %s"\n' "$1" | curl -fsS --connect-timeout 15 --max-time 300 --config - "${@:2}"
}

# Prints the token for the code. A code that is used up is fine while the token it gave still works,
# so the same command can be run again after a failure.
get_token() {
  local code="$1" answer status old
  answer="$(printf '{"code":"%s"}' "$code" |
    curl -sS -w '\n%{http_code}' -H 'content-type: application/json' --data-binary @- "$URL/api/v1/runner/setup")" ||
    fail "$URL did not answer."
  status="${answer##*$'\n'}"
  if [ "$status" = 200 ]; then
    printf '%s' "${answer%$'\n'*}" | "$NODE" -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).token'
    return
  fi
  old="$(env_value RUNNER_TOKEN)"
  if [ -n "$old" ] && [ "$(env_value API_URL)" = "$URL" ] && with_token "$old" -o /dev/null "$URL/api/v1/runner/commands" 2>/dev/null; then
    printf '%s' "$old"
    return
  fi
  case "$status" in
    401) fail "this setup code was used or has expired. Get a new command in Settings > Runners." ;;
    429) fail "too many attempts. Wait a minute and run this again." ;;
    *) fail "$URL answered with status $status. Is the address right, and Crewfloor up to date?" ;;
  esac
}

runs_in_progress() {
  grep -ls '"state": *"started"' "$APP"/.local/runner/journal/*.json 2>/dev/null | wc -l | tr -d ' '
}

prepare() {
  local code token
  read -r code
  umask 077
  set_paths
  mkdir -p "$HOME_DIR"
  [ "$(runs_in_progress)" = 0 ] || fail "$(runs_in_progress) run(s) are in progress on this runner. Let them finish and run this again."
  CLEANUP=""
  trap '[ -z "$CLEANUP" ] || rm -rf "$CLEANUP"' EXIT
  find_node
  token="$(get_token "$code")"
  install_app "$token"
}

# Installs beside the version that is there, so a failure leaves that one working.
install_app() {
  local token="$1" version manager projects node_dir
  node_dir="$(dirname "$NODE")"
  add_path "$node_dir"
  say "Downloading the runner from $URL..."
  rm -rf "$HOME_DIR/app.new"
  mkdir "$HOME_DIR/app.new"
  if [ -e "$APP/.env" ]; then cp -p "$APP/.env" "$HOME_DIR/app.new/.env"; fi
  cd "$HOME_DIR/app.new"
  set_env API_URL "$URL"
  set_env RUNNER_TOKEN "$token"
  # Kept at once, so a failure below does not lose the token that the code was traded for.
  mkdir -p "$APP"
  cp -p .env "$APP/.env"
  version="$(with_token "$token" -D - -o "$HOME_DIR/runner.tgz" "$URL/api/v1/runner/bundle" | version_header)" ||
    fail "the runner could not be downloaded."
  tar -xzf "$HOME_DIR/runner.tgz"
  rm "$HOME_DIR/runner.tgz"
  printf '%s\n' "$version" >.version

  if ! grep -q '^PROJECT_ROOTS=' .env; then
    projects="$HOME/Projects"
    if [ ! -d "$projects" ] && [ -d "$HOME/projects" ]; then projects="$HOME/projects"; fi
    mkdir -p "$projects"
    set_env PROJECT_ROOTS "$projects"
  fi
  # Apart from the worktrees of a Crewfloor installed on this computer.
  grep -q '^RUNNER_WORKTREE_DIR=' .env || set_env RUNNER_WORKTREE_DIR "$HOME_DIR/worktrees"

  say "Installing its packages..."
  manager="$("$NODE" -p 'JSON.parse(require("fs").readFileSync("package.json", "utf8")).packageManager')"
  set -- --filter '@crewfloor/runner...'
  # The extensions are named too: their runner parts resolve their packages from their own folders.
  if ls extensions/*/package.json >/dev/null 2>&1; then set -- "$@" --filter './extensions/**'; fi
  CI=true "$node_dir/npx" -y "$manager" install --frozen-lockfile --prod "$@" --reporter append-only \
    --loglevel warn </dev/null || fail "the packages could not be installed."

  if [ "$OWN" != yes ]; then
    # So `npm install -g` works for this user without root, and finds npm at all.
    [ -e "$HOME/.npmrc" ] || printf 'prefix=${HOME}/.local\n' >"$HOME/.npmrc"
    mkdir -p "$HOME/.local/bin"
    if [ "$node_dir" = "$HOME_DIR/node/bin" ]; then
      for tool in node npm npx; do ln -sf "$node_dir/$tool" "$HOME/.local/bin/$tool"; done
    fi
  fi
  write_start "$NODE"
}

version_header() { tr -d '\r' | sed -n 's/^[Xx]-[Rr]unner-[Vv]ersion: *//p' | tail -n 1; }

# Runs before every start of the service, as its user. A Crewfloor that does not answer is no
# failure: the version that is there starts. So a version that cannot start is replaced too.
update() {
  local latest token
  umask 077
  GOAL=updated OWN=yes
  set_paths
  URL="$(env_value API_URL)"
  token="$(env_value RUNNER_TOKEN)"
  latest="$(with_token "$token" --max-time 20 -I "$URL/api/v1/runner/bundle" 2>/dev/null | version_header)" || return 0
  if [ -z "$latest" ] || [ "$latest" = "$(cat "$APP/.version" 2>/dev/null)" ]; then return 0; fi
  CLEANUP=""
  trap '[ -z "$CLEANUP" ] || rm -rf "$CLEANUP"' EXIT
  find_node
  install_app "$token"
  swap
  say "The runner was updated to version $latest."
}

# Sets one line of ./.env and leaves the others.
set_env() {
  { grep -v "^$1=" .env 2>/dev/null || true; } >.env.next
  printf '%s=%s\n' "$1" "$2" >>.env.next
  mv .env.next .env
}

# The pid file goes first: after a power cut it can name another program that is running now.
write_start() {
  cat >"$HOME_DIR/start.sh" <<EOF
#!/bin/bash
# Written by Crewfloor's runner setup; the service starts this.
export PATH=$(printf %q "$PATH")
if [ "\${1:-}" != started ]; then
  cd $(printf %q "$HOME_DIR") || exit 1
  [ -d app ] || mv app.old app
  if [ -d app.old/.local ] && [ ! -d app/.local ]; then mv app.old/.local app/.local; fi
  /bin/bash app/apps/runner/install.sh --update || export CREWFLOOR_UPDATE_FAILED=1
  # Read again: an update writes this file anew.
  exec /bin/bash "\$0" started
fi
export CREWFLOOR_RUNNER_VERSION="\$(cat $(printf %q "$APP/.version"))"
cd $(printf %q "$APP/apps/runner") || exit 1
rm -f ../../.local/runner/runner.pid
exec $(printf %q "$1") --import tsx src/index.ts
EOF
  chmod 700 "$HOME_DIR/start.sh"
}

# With the runner stopped: puts the new version in place, with the state of the old one. start.sh
# finishes it after a power cut between two of these steps.
swap() {
  set_paths
  rm -rf "$HOME_DIR/app.old"
  mv "$APP" "$HOME_DIR/app.old"
  mv "$HOME_DIR/app.new" "$APP"
  if [ -d "$HOME_DIR/app.old/.local" ]; then mv "$HOME_DIR/app.old/.local" "$APP/.local"; fi
  rm -rf "$HOME_DIR/app.old"
}

# The runner writes its pid after its own checks, so a pid that lives means it is running.
wait_started() {
  local pid i
  set_paths
  for i in $(seq 1 30); do
    pid="$(cat "$APP/.local/runner/runner.pid" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}

report() {
  set_paths
  # The same programs as the service sees.
  eval "$(grep '^export PATH=' "$HOME_DIR/start.sh")"
  cd "$APP/apps/runner"
  say ""
  say "On this runner:"
  node_bin="$(sed -n 's/^exec \(.*\) --import tsx .*/\1/p' "$HOME_DIR/start.sh")"
  eval "$node_bin --import tsx src/host-tools.ts \"\$1\""
}

# Calls a function above as the runner's user, with a clean environment.
as_user() {
  local names="say fail has node_ok find_node download_node set_paths add_path env_value with_token get_token runs_in_progress prepare install_app version_header update set_env write_start swap wait_started report"
  local script
  script="set -euo pipefail
$(declare -p NODE_VERSION URL OWN)
$(for name in $names; do declare -f "$name"; done)
cd \"\$HOME\"
\"\$@\""
  if [ "$(id -un)" = "$RUN_AS" ]; then
    PATH="$USER_PATH" bash -c "$script" crewfloor "$@"
  else
    runuser -u "$RUN_AS" -- env -i HOME="$RUN_HOME" USER="$RUN_AS" LOGNAME="$RUN_AS" LANG="${LANG:-C.UTF-8}" \
      ${HTTPS_PROXY:+HTTPS_PROXY="$HTTPS_PROXY"} PATH="$USER_PATH" bash -c "$script" crewfloor "$@"
  fi
}

# The PATH of a person's own terminal, where nvm and Homebrew put their programs.
login_path() {
  local shell
  shell="$(getent passwd "$RUN_AS" | cut -d: -f7)"
  runuser -u "$RUN_AS" -- env -i HOME="$RUN_HOME" USER="$RUN_AS" TERM=dumb PATH="$USER_PATH" timeout 15 \
    "${shell:-/bin/bash}" -ilc 'printf "\n__PATH__%s\n" "$PATH"' </dev/null 2>/dev/null | sed -n 's/^__PATH__//p' | tail -n 1
}

linux_user() {
  [ "$(id -u)" = 0 ] || fail "it needs administrator rights here. Run it with sudo, as Settings > Runners shows it."
  [ -d /run/systemd/system ] || fail "this system does not use systemd. Set the runner up by hand: Settings > Runners > Add runner."
  USER_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
  if [ "$OWN" = yes ]; then
    RUN_AS="${SUDO_USER:-root}"
    [ "$RUN_AS" != root ] || fail "--own-user needs your own account: run the command with sudo, not as root."
  else
    RUN_AS=crewfloor
    id "$RUN_AS" >/dev/null 2>&1 || {
      say "Creating the user $RUN_AS..."
      useradd --create-home --shell /bin/bash "$RUN_AS"
    }
  fi
  RUN_HOME="$(getent passwd "$RUN_AS" | cut -d: -f6)"
  if [ "$OWN" = yes ]; then
    found="$(login_path || true)"
    USER_PATH="${found:-$USER_PATH}"
  fi
}

linux_service() {
  cat >"/etc/systemd/system/$SERVICE.service" <<EOF
[Unit]
Description=Crewfloor runner
Wants=network-online.target
After=network-online.target

[Service]
User=$RUN_AS
ExecStart=/bin/bash "$RUN_HOME/.crewfloor/remote/start.sh"
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --quiet "$SERVICE"
  systemctl start "$SERVICE"
}

mac_service() {
  local plist="$HOME/Library/LaunchAgents/$LABEL.plist" i
  mkdir -p "$HOME/Library/LaunchAgents"
  cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>/bin/bash</string><string>$HOME/.crewfloor/remote/start.sh</string></array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>$HOME/.crewfloor/remote/runner.log</string>
<key>StandardErrorPath</key><string>$HOME/.crewfloor/remote/runner.log</string>
</dict></plist>
EOF
  # launchd can still be busy with the one that was just stopped.
  for i in 1 2 3 4 5; do
    if launchctl bootstrap "gui/$(id -u)" "$plist" 2>/dev/null; then return; fi
    sleep 1
  done
  fail "macOS did not start the service. Try: launchctl bootstrap gui/$(id -u) \"$plist\""
}

main() {
  local code="" system
  URL="" OWN=no
  if [ "${1:-}" = --update ]; then
    update
    return
  fi
  while [ $# -gt 0 ]; do
    case "$1" in
      --own-user) OWN=yes ;;
      --url | --code)
        [ $# -gt 1 ] || fail "$1 needs a value. Copy the whole command from Settings > Runners."
        if [ "$1" = --url ]; then URL="${2%/}"; else code="$2"; fi
        shift
        ;;
      *) fail "unknown option $1" ;;
    esac
    shift
  done
  [[ "$URL" =~ ^(https://[A-Za-z0-9.:-]+|http://(localhost|127\.0\.0\.1)(:[0-9]+)?)$ ]] || fail "--url must be the https address of your Crewfloor."
  [[ "$code" =~ ^[A-Za-z0-9-]+$ ]] || fail "--code is missing. Copy the whole command from Settings > Runners."
  has curl || fail "curl is missing. Install it and run this again."
  has tar || fail "tar is missing. Install it and run this again."
  cd /

  system="$(uname -s)"
  case "$system" in
    Linux) linux_user ;;
    Darwin)
      [ "$(id -u)" != 0 ] || fail "run it without sudo on a Mac: the runner works as you."
      OWN=yes RUN_AS="$(id -un)" RUN_HOME="$HOME" USER_PATH="$PATH"
      ;;
    *) fail "this system is not supported. On Windows, run the Linux command inside WSL2." ;;
  esac

  printf '%s\n' "$code" | as_user prepare
  say "Starting the runner..."
  if [ "$system" = Linux ]; then
    systemctl stop "$SERVICE" 2>/dev/null || true
    as_user swap
    linux_service
  else
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    as_user swap
    mac_service
  fi
  if ! as_user wait_started; then
    if [ "$system" = Linux ]; then
      journalctl -u "$SERVICE" -n 15 --no-pager -o cat >&2 || true
      fail "it does not start; see above."
    fi
    tail -n 15 "$HOME/.crewfloor/remote/runner.log" >&2 || true
    fail "it does not start; see above."
  fi
  if [ "$system" = Linux ] && [ "$OWN" = no ]; then as_user report "$RUN_AS"; else as_user report ""; fi
  say ""
  say "The runner is running and starts by itself from now on. Settings > Runners shows it online."
  if [ "$system" = Linux ]; then
    say "Its log: journalctl -u $SERVICE"
  else
    say "Its log: $RUN_HOME/.crewfloor/remote/runner.log"
  fi
}

# Last line on purpose: a download that stops halfway runs nothing.
main "$@"
