---
name: knotport-emulator
description: >-
  iOS Simulator control from inside Knotport, with the live device view in Knotport's
  emulator pane. Use when driving a booted Apple Simulator on macOS: taps,
  gestures, typing, hardware buttons, rotation, and the accessibility tree, or
  when an iOS change needs simulator evidence. For an Android device or emulator
  use the Android emulator skill; build and install the app with xcodebuild or
  simctl first.
license: Apache-2.0
---

# Knotport Emulator

This discovery stub loads the version-matched guide from the Knotport executable used for this session.

Prefer Knotport over raw `serve-sim` or direct `simctl` for simulator control inside Knotport; it
handles device scoping, helper lifecycle, and worktree context.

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
KNOTPORT skills get knotport-emulator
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
