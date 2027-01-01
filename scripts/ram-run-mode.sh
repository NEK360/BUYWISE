#!/usr/bin/env bash
# Decide which native-default RAM run this workflow invocation may perform.
#
#   pull_request                         -> preflight (never full)
#   workflow_dispatch, mode missing/""   -> preflight (safe default)
#   workflow_dispatch, mode=preflight    -> preflight
#   workflow_dispatch, mode=full         -> full (3+3 repeats)
#   workflow_dispatch, any other mode    -> exit 1 (nothing runs)
#   any other event                      -> exit 1 (nothing runs)
#
# Inputs: EVENT_NAME, DISPATCH_MODE. Writes PREFLIGHT_ONLY and RUN_KIND to $GITHUB_ENV
# when that variable is set. Local variables only; nothing is read from the environment
# that could be unset under `set -u`.
set -euo pipefail

event="${EVENT_NAME:-}"
requested="${DISPATCH_MODE:-}"

case "$event" in
  pull_request)
    kind=preflight
    ;;
  workflow_dispatch)
    case "$requested" in
      ""|preflight) kind=preflight ;;
      full) kind=full ;;
      *)
        echo "ERROR: invalid dispatch mode '$requested' (expected 'preflight' or 'full'); nothing was run." >&2
        exit 1
        ;;
    esac
    ;;
  *)
    echo "ERROR: unsupported event '$event' for the native-default RAM workflow; nothing was run." >&2
    exit 1
    ;;
esac

if [ "$kind" = "full" ]; then preflight=false; else preflight=true; fi
if [ -n "${GITHUB_ENV:-}" ]; then
  printf 'PREFLIGHT_ONLY=%s\nRUN_KIND=%s\n' "$preflight" "$kind" >> "$GITHUB_ENV"
fi
echo "run mode: $kind (event=$event)"
