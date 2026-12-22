#!/bin/bash
# ctxkeep, observe mode: logs token counts in every session of this environment and changes nothing.
# It never fails the session: any error leaves ctxkeep out.
(
  set -e
  t=$(mktemp -d)
  curl -fsSL --retry 3 --max-time 60 -o "$t/ctxkeep.mjs" \
    https://raw.githubusercontent.com/anandaanv/ctxkeep/6ee9ec427476757ba87d917b060b6d24ab7d10c6/dist/ctxkeep.mjs
  echo "cfff9aa295cfb31d9c092c1de92a6a9cef2881e26f22997f006563e13cd468f9  $t/ctxkeep.mjs" | sha256sum -c -
  node "$t/ctxkeep.mjs" init --user
) || echo "ctxkeep was not installed"
exit 0
