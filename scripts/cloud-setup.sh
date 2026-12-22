#!/bin/bash
# ctxkeep, observe mode: logs token counts in every session of this environment and changes nothing.
# It never fails the session: any error leaves ctxkeep out.
(
  set -e
  t=$(mktemp -d)
  curl -fsSL --retry 3 --max-time 60 -o "$t/ctxkeep.mjs" \
    https://raw.githubusercontent.com/anandaanv/ctxkeep/1f895681b123885f2d7acbda897b7353f5e8a713/dist/ctxkeep.mjs
  echo "968301acaee1347b7761e4cac2ea31937a1bc6380290eee907dcf5b88223e93b  $t/ctxkeep.mjs" | sha256sum -c -
  node "$t/ctxkeep.mjs" init --user
) || echo "ctxkeep was not installed"
exit 0
