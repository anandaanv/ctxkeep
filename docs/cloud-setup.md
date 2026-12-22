# Cloud setup

There are two ways to get ctxkeep into Claude Code cloud sessions. Both were tested in real cloud sessions on 2026-12-22 with Claude Code 2.1.355.

| | Setup script | Committed files |
| --- | --- | --- |
| Covers | Every session in one cloud environment, any repository | One repository |
| Loaded in a session with one repository | Yes, in two different repositories | Yes |
| Loaded in a session started with no repository, one cloned later | Yes | Documented as not loading |
| Loaded in a Claude project's threads | Not tested | Documented as not loading |
| Changes the repository | No | Yes |

Use the setup script. With both installed, each call was still logged once.

## The setup script

Paste this into the environment's **Setup script** field:

```bash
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
```

It downloads one pinned build, checks its SHA-256 and adds the hooks to `~/.claude/settings.json`. If any step fails, the session starts without ctxkeep. It needs `raw.githubusercontent.com`, which the default network access allowed in the tests.

To update, copy the script again from `scripts/cloud-setup.sh`.

## Committed files

Run `node dist/ctxkeep.mjs init --dir <repository>` and commit the three files it writes.

## Reading the report

In a session, run `node ~/.claude/ctxkeep/ctxkeep.mjs report`, or `node .claude/ctxkeep/ctxkeep.mjs report` for committed files.

## Limits

- The log is on the session's VM. It is lost when the VM is reclaimed, so run the report before you leave the session.
- In a session with no repository at start, the log is in the start folder (`/home/user/.ctxkeep` in the test), not in the repository cloned later.
- Setup scripts must exit 0, and should finish within about five minutes to be cached. This one took a few seconds.
- Copilot CLI loads repository hooks only in a trusted folder.
