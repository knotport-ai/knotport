---
name: start-a-worker
topic: knotport-orchestration
summary: When to delegate vs handle directly, placement flags, and the four-heading spec shape.
---

# Start a worker

## Delegate vs handle directly

- Start a worker for anything you expect to take several steps: code, debugging, builds, web or browser checks, papers, research, long investigation. Your own subagents would keep your chat busy.
- Do questions, single lookups and checks, and git operations yourself, with no item.
- For lasting work reuse one titled item or run `knotport bot item add --title '...' --status in-progress` (planned if deferred).

## Key decision flags

Read `worker-start --help` only if a start is refused.

- Repo work: `--worktree new-child --repo <project>`, a new child Git worktree (outside a bot home, omit `--repo` for the same project).
- No repo: from a bot's chat, leave out `--worktree` and `--repo`. The worker gets its own folder outside the bot home, so name in the spec every file and link it needs.
- An existing workspace: `--worktree <selector>` without `--repo`.
- `--agent <agent>`: user-named agent, or your own agent on the same host. Omit `--model` unless asked.
- `--item <n>`: link all eligible local workers and reviewers.
- `--environment local` for local starts, or `--on <server>` for paired servers (see the `place-remote` card).

## Recommended spec shape

Write multiline English specs to a file from `mktemp` with no template (never under bot home) and pass `--spec-file` (no heredocs). Use headings:

```text
Goal: <one sentence stating the outcome>
Why: <one or two sentences of context for trade-offs>
Done means: <checkable completion criteria>
Stops to avoid: <what not to pause or ask about>
```

## After starting

Start independent workers in one shell command, follow any `next` action in the receipt, and end your turn with one short sentence on what you started. Knotport wakes you when mail arrives; do not poll or read through a worker's terminal.
