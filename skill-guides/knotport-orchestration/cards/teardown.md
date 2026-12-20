---
name: teardown
topic: knotport-orchestration
summary: Worker settlement, auto-release lifecycle, --keep-open, and cleaning up finished or failed workspaces.
---

# Worker teardown

## Three distinct endings

Keep these states separate:

- **Settled**: the Dispatch and Task have an outcome (`worker_done`, confirmed exit, or fence).
- **Ended**: the agent session closed and is dormant, while records persist for inspection or follow-up `send --to dispatch:<id>`.
- **Destroyed**: the process is proven gone. Silence, a timeout, or `unverifiable` liveness does not prove exit.

## Auto-release and keeping sessions open

- An accepted `worker_done` report arms automatic release once the worker rests: startup terminals and non-`--keep-open` terminals close with the worker. Failed starts stay open for inspection.
- Pass `--keep-open` to `worker-start` (or run `knotport orchestration worker-keep-open --dispatch <id>`) to keep a worker chat or terminal open after completion. Auto-close and keep-open do not alter Task outcome.

## Stopping, releasing, and abandoning

Run `knotport orchestration <cmd> --help` for full flags:

- `worker-release --dispatch <id>`: post-completion cleanup for a settled worker, or reclamation of an eligible live terminal left by a failed start. On `release_pending`, recovery retries automatically; on `release_unknown`, inspect `worker-show` and retry with a fresh request rather than using a broad `terminal close`.
- `worker-stop --dispatch <id>`: cancels an unsettled owned worker on confirmed stop or exit. On `stop_unknown`, inspect `worker-show` and report the blocker instead of blindly retrying.
- `worker-abandon --dispatch <id>`: fences and settles an assignment while retaining possibly-live resources when intentionally abandoning work.

## Cleaning merged workspaces

Check `knotport orchestration worker-list --include-remote` and `knotport worktree ps` before removing any workspace. Remove child worktrees only after work is settled, branches are merged or discarded with owner intent, and no live or user-owned process remains.
