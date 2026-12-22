#!/bin/bash
set -euo pipefail

finish() {
  local status=$?
  trap - EXIT
  if [ "$status" -ne 0 ]; then
    echo "Installation stopped. See the message above." >&2
  fi
  if [ -t 0 ]; then
    read -r -p "Press Enter to close this window..." || true
  fi
  exit "$status"
}
trap finish EXIT

# Parse the entire launch before the updater can replace this file.
launch() {
  unset CDPATH CI
  cd -P "$(/usr/bin/dirname "$0")"
  umask 077
  export APP_VARIANT=prod
  # Terminal may start with only the system PATH. Keep version-manager choices first.
  export PATH="${PATH:-/usr/bin:/bin}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  local tool status
  for tool in node npm npx git pod xcodebuild; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      echo "Cannot find $tool. Check the MacBook setup in docs/ios-installation.md." >&2
      return 1
    fi
  done
  node scripts/ios-launch.cjs "$@" || {
    status=$?
    if [ "$status" -eq 75 ] && [ -z "${BUBUDUDU_RESTARTED:-}" ]; then
      export BUBUDUDU_RESTARTED=1
      exec /bin/bash ./installbubududu.command "$@"
    fi
    return "$status"
  }
}
launch "$@"
