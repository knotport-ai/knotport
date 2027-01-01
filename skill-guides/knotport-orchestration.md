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

# Knotport orchestration

Substitute `KNOTPORT` with the executable used for `skills get`. If your prompt has a preamble with Task and Dispatch IDs, you are a worker: follow the preamble (`ask`, then end your turn; Knotport wakes you). When reporting effort, read `--effort` or process argv—never numeric `reasoning_effort` (not 0–100; e.g. claude-opus-5-5: low=5, medium=10, high=15, xhigh=40).

## Core contract

```text
KNOTPORT orchestration worker-start --environment local --spec "<task>" --worktree current --agent <agent>
KNOTPORT orchestration send --to dispatch:<dispatch_id> --subject "<topic>" --body "<message>" [--interrupt]
KNOTPORT orchestration reply --id <message_id> --body "<answer>"
KNOTPORT orchestration worker-read --dispatch <dispatch_id>
KNOTPORT orchestration inbox --terminal run:<run_id> --limit 50
```

- **Targeting**: pass `--environment local` on local `worker-start`, `run-create`, `task-create`, `task-list`, and `worker-list`; use `--on <server>` for paired servers. `<agent>` is the user-named agent or your own agent on the same host (else ask; missing CLIs fail as `agent_readiness` timeout). Add `--model` only if named.
- **Worktrees**: `--worktree current` uses your workspace (folder projects stay in `current` or an existing selector; a bot's worker without `--repo` or a selector gets its own folder); `--worktree <selector>` reuses an existing workspace (omit `--repo`; message any live worker there instead of starting a second; never touch unrelated active workspaces); `new-child --name <short>` nests a Git worktree (bots and folder workspaces add `--repo`); `new-top-level --repo id:<repoId> --name <short>` has no parent. For user-facing chats with nothing returning, use `worktree create --no-parent --agent <agent> --prompt "<brief>" --json`. Load `references/placement-and-remote.md` for another project/machine or a projectless workspace.
- **Fan-out & wakes**: The host enforces fan-out limits. Start independent workers from one shell command (`references/parallel-start.md`), then **end your turn**—Knotport wakes you (never poll, run watch scripts, create checkouts yourself, or steer/read through a worker's terminal).
- **Failures & receipts**: on `send`, `reply`, or `worker-start` failure, follow only what the CLI prints and keep `--body-file`/`--spec-file` unchanged; never retry on your own or with a new ID. Follow any receipt `next`; on failed `worker-start`, read `failedStage` and load `references/recovery-and-cleanup.md`.
- **Follow-ups & lifecycle**: `send --to dispatch:<id>` works in any state (reopens finished/closed workers for a follow-up Task without `--on`; `--interrupt` stops a busy turn if supported; legacy `dispatch_inactive` -> `worker-start --on <server>`). Finished workers auto-close with their startup and non-`--keep-open` terminals (failed setup stays open); keep a chat open with `--keep-open` or `worker-keep-open --dispatch <id>`.
- **Bots**: one set to do work itself starts workers only if asked. `--type status` never wakes (recorded on item); use `reply --id <message_id>` to answer or `--type question|handoff` to wake (status is refused while a bot waits up to 24h or item close).

## Outcomes, specs & safety

- **Wakes**: act on whole chat messages or run the named `check` command. Answer `question` via `reply` when covered by instructions, else ask the user.
- **Settlement**: `worker_done` settles its Task (`succeeded` completes and unblocks dependents even when findings list problems; `failed` fails—never mark completed). For `escalation` with `stopReason`: `lost` -> inspect `worker-show` first (`unverifiable` liveness never authorizes mail or retry; report uncertainty); `exited` -> confirmed exit (stop if needed, retry or report). Silence, a timeout, or `unverifiable` liveness never proves exit or authorizes autonomous recovery; load `references/recovery-and-cleanup.md` for user cancellation or abandonment.
- **Specs & sub-dispatch**: write coordination rules, commit guidelines, specs and worker/bot messages in English; reply to the user in their language. Make each spec self-contained (target, change, constraints, editable scope, verification evidence); send fixes to a worker unless the user gave them to you. Only put `Allow sub-dispatch.` on line 1 when explicitly authorized (host caps nesting; authorized helpers pass `--from <self>` to `worker-start` and `reply`, and wait for every helper to settle). When a machine was named or chosen, end a new Task's `--spec` with `Placement: <machine name> (<kind> <id>), <reason>.` (this machine is `this machine (local)`). Fetch this guide once; summarize worker evidence and rerun checks only for gaps or contradictions.

<!-- profile: guided:start -->

### Guided checklist

1. Before starting: verify `--worktree` placement and start independent workers in one shell command (`references/parallel-start.md`).
2. After starting: follow any `next` in receipts, then end your turn.
3. On wake: handle every message in the batch, reply to `question` mail or escalate to the user, check `worker-show` before acting on `lost`, and once all workers settle report per Task (outcome, evidence, open blockers).
4. If a later Task depends on clean results rather than completion, start it yourself after reading the predecessor's report instead of wiring a DAG dependency.

<!-- profile: guided:end -->

## References

`KNOTPORT skills get knotport-orchestration --reference references/<file>.md`

| Situation                                                                 | Reference                            |
| ------------------------------------------------------------------------- | ------------------------------------ |
| Task DAGs, several Runs                                                   | `references/coordinator-loop.md`     |
| Another project or machine, child worktrees, SSH, WSL, a connected server | `references/placement-and-remote.md` |
| Group messages                                                            | `references/messaging-and-gates.md`  |
| A failed or unknown worker; retry, stop, reset                            | `references/recovery-and-cleanup.md` |
| How a worker ends: settled, ended, destroyed                              | `references/worker-teardown.md`      |
| Several independent workers at once                                       | `references/parallel-start.md`       |
| Custom argv or terminal layout                                            | `references/low-level-topology.md`   |
