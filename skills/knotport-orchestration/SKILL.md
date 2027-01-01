---
name: knotport-orchestration
description: >-
  Run work in separate Knotport worker agents and get their results back. Use when
  the user invokes /knotport-orchestration, asks for Knotport workers or supervision
  (monitor, task DAGs, ask/reply, decision gates), or asks to split,
  parallelize or fan out code changes across agents, worktrees or branches;
  use Knotport workers for those. Also use when the work needs a different agent
  (such as Codex from Claude) or its own Knotport workspace: "Have Codex (or
  Claude) review this and report back" means a Knotport worker of that agent.
  Also use when you are a dispatched worker (a prompt with Task and Dispatch
  IDs: ask, worker_done), or a Knotport bot whose chat would be tied up by long
  work, research included. Otherwise, unless the user asks for Knotport workers
  or a named agent, searches, reads and research in your workspace stay with your
  own subagents, even in parallel. Use `knotport-cli` to hand work off
  with nothing expected back ("hand off", "handover", "give this to another
  agent", "another worktree"), and for terminal control, shell commands,
  worktree management, and reading or waiting on terminals.
---

# Knotport Orchestration

This discovery stub loads the version-matched guide from the Knotport executable used for this session.

Never substitute a non-Knotport subagent tool when the user asked for Knotport orchestration.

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
KNOTPORT skills get knotport-orchestration
```

That prints the compact, version-matched guide for the exact binary that will handle your
next commands. It covers the normal local coordinator loop and dispatched-worker
obligations. For a conditional action gate such as remote placement, uncertain release
recovery, or expanded DAG work, load only the reference that gate names with
`KNOTPORT skills get knotport-orchestration --reference references/<file>.md`
(`--references` lists the names). If that binary rejects `--reference`, run
`KNOTPORT skills get knotport-orchestration --full` and read the named bundled reference before acting.

Use the selected executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while Knotport is busy or restarting: wait a few
seconds and retry the command. Before retrying a command that changes something, check whether
it already took effect, and reuse any request ID the error names. `KNOTPORT open` can bring Knotport's
window to the front over the user's work, so never run it to retry a failed command. Run it only
when the user asks, or when Knotport is really not running: `KNOTPORT status --json` reports
`result.app.running: false` and no `result.app.restarting`, or every command, `KNOTPORT status` included, still cannot connect
after about 30 seconds of retries. If a command fails with `runtime_access_denied`, your
sandbox blocked the connection: re-run it with escalated permissions, and do not run
`KNOTPORT open` or restart Knotport. If `skills get` is unknown,
explain that updating Knotport restores the guide; use `--help` for read-only discovery and do not
guess unsupported commands.
