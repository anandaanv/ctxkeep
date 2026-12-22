#!/bin/bash
# ctxkeep, observe mode: logs token counts in every session of this environment and changes nothing.
# It never fails the session: any error leaves ctxkeep out.
(
  set -e
  t=$(mktemp -d)
  curl -fsSL --retry 3 --max-time 60 -o "$t/ctxkeep.mjs" \
    https://raw.githubusercontent.com/anandaanv/ctxkeep/0f4d7ea9e52d75cf4e595ec2a3c0ff1eb5705fbd/dist/ctxkeep.mjs
  echo "b830e8c07c07c839801362b40283b765874dc593bf52e5efe12aed5d73cce5b9  $t/ctxkeep.mjs" | sha256sum -c -
  node "$t/ctxkeep.mjs" init --user
) || echo "ctxkeep was not installed"
exit 0
