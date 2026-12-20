---
name: place-remote
topic: knotport-orchestration
summary: Choosing local versus paired-server execution with host list, project setups, and --on.
---

# Place remote work

Only a coordinator places work on another machine. A dispatched worker asks its coordinator instead of passing `--on`.

## 1. Discover hosts and project readiness

```text
knotport host list --json
knotport project setups --environment local --json
knotport project setups --environment <server_id> --json
```

- In `host list`, `kind: local` is this machine and `kind: environment` is a paired server (`--on <name>`, or its id when names collide).
- Query `project setups` once for `--environment local` and once per paired server in one shell command (unset `KNOTPORT_PAIRING_CODE` and `KNOTPORT_REMOTE_PAIRING` for server reads).
- A row is usable for a new worktree when `setupState` is `ready`, `repoId` is non-empty, `kind` is not `folder`, and `hostId` is `local` on the answering host. An unreachable server is unchecked, not absent.

## 2. Decide placement

Apply the first matching rule:

1. Honor an explicit user machine choice for this project; if unusable or unchecked, stop and tell the user rather than substituting another machine.
2. Reuse the Run's earlier machine and repo if still usable and this machine did not become usable since.
3. If usable on this machine, run locally with `--environment local` (no `--on`).
4. If registered on this machine but unusable, stop and tell the user.
5. If usable on one paired server, start there with `--on <server>`.
6. If usable on several servers, or usable nowhere with an unchecked server, ask the user once.

## 3. Start, record, and follow up

- Pass `--on <server> --worktree new-child|new-top-level --repo id:<repoId>` using the chosen host's own `repoId` (`--worktree current` is invalid with `--on`; omit `--repo` when reusing an existing workspace selector).
- End a new Task's spec with `Placement: <machine name> (<kind> <id>), <reason>.` (this machine is `this machine (local)`).
- After start, mail remote workers via `send --to dispatch:<id>` without `--on`; answer remote mail with plain `reply --id <msg_id>`.
