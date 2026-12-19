---
name: knotport-cli
description: >-
  Operate Knotport-managed worktrees, folder contexts, terminals, repos, automations, worktree
  comments, and Knotport's embedded browser through the `knotport` CLI. Use when the user says
  "$knotport-cli", "Knotport worktree", "child worktree", "spawn codex/claude in a worktree",
  "read/wait/send Knotport terminal", "handoff" / "handover" / "give this to another agent",
  "ask/tell/message another agent" (including an agent on a paired Knotport server), or
  "Knotport browser". Also use for opening, testing, screenshotting, or checking how a local or
  external web page renders while working in Knotport, unless the user or project names another
  browser tool; plain HTTP or API calls (curl, fetch) do not need it. Prefer it over raw git
  worktree, ad hoc PTYs, or Computer Use when Knotport state is involved. Use Computer Use only
  when a visible window needs GUI control that a CLI, filesystem, or API cannot do.
---

# Knotport CLI

This discovery stub loads the version-matched guide from the Knotport executable used for this session.

## Resolve the CLI for this session

Choose the executable once and reuse it for every later command:

- If the `KNOTPORT_CLI_COMMAND` environment variable is set, use its value. Knotport exports it
  in sessions it starts when it knows their executable, such as WSL terminals and agent
  chats.
- Otherwise, in a dev checkout whose session exposes `KNOTPORT_DEV_REPO_ROOT`, use `knotport-dev`.
- Otherwise, on Linux outside a Knotport-managed terminal, use `knotport-ide`, the name the
  Linux packages and the CLI registration install.
- Otherwise, use `knotport`.

Below, `KNOTPORT` is a placeholder for the executable you resolved. Substitute it before
running anything; do not create a shell variable or run `KNOTPORT` literally. This works the
same way in POSIX shells, PowerShell, and cmd.exe.

If the selected executable cannot run, report its exact error and stop. Do not fall through
to another executable, which could silently target a different Knotport build. Exception: on
Windows, when `KNOTPORT_CLI_COMMAND` or `KNOTPORT_TERMINAL_HANDLE` is set (Knotport supplied the
executable), a sandboxed shell that reports it as not recognized or access denied before
Knotport itself runs cannot read Knotport's install. Re-run that command, and later Knotport commands,
with escalated permissions before giving up.

## Shell quoting and multiline input

Write multiline text (or text with shell metacharacters) to a file with your file tool, then pass
that file flag (`--body-file`, `--spec-file`, `--text-file`, `--comment-file`, `git commit -F`,
`gh ... --body-file`). Never use heredocs (`<<`) or here-strings (`<<<`); they can hang the shell.
For short inline values, quote each argument for your shell (prefer single quotes in POSIX shells
so `$(...)` and backticks never expand).

## Load the version-matched guide before running Knotport commands

```text
KNOTPORT skills get knotport-cli
```

Run `skills get` as shown, without `--json`: `--json` packs the guide into one escaped line.
If your tool cuts the middle out of the guide, read only the missing line range rather than
loading the whole guide again. Prefer `--json` for other commands. Use the selected
executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while Knotport is busy or restarting: wait a
few seconds and retry the command. Before retrying a command that changes something, check
whether it already took effect, and reuse any request ID the error names. `KNOTPORT open` can
bring Knotport's window to the front over the user's work, so never run it to retry a failed
command. Run it only when the user asks, or when Knotport is really not running:
`KNOTPORT status --json` reports `result.app.running: false` and no `result.app.restarting`, or every command, `KNOTPORT status`
included, still cannot connect after about 30 seconds of retries. If a command fails with
`runtime_access_denied`, your sandbox blocked the connection: re-run it with escalated
permissions, and do not run `KNOTPORT open` or restart Knotport. If `skills get` is unknown, explain
that updating Knotport restores the guide; use `--help` for read-only discovery and do not guess
unsupported commands.
