#!/bin/bash
set -euo pipefail
exec /bin/bash "$(/usr/bin/dirname "$0")/installbubududu.command" --full
