---
name: start-a-worker
topic: knotport-orchestration
summary: When to delegate to a worker versus handle work directly, key placement flags, and the four-heading spec shape.
---

# Start a worker

## Delegate vs handle directly

- Start a worker when the task needs a worktree (code edits, builds, or test runs), when independent parts can run in parallel, or when investigation would bloat your context.
- Handle work directly for lookups, status checks, read-only inspection to make a decision, or checking a delivered result. Reading project files read-only before deciding is fine.
- A bot home holds notes, not code: edits, builds, and tests happen in a worker worktree, not in your home directory.

## Key decision flags

Run `knotport orchestration worker-start --help` for the full option list. The flags that shape placement and ownership are:

- `--worktree new-child --repo <project>`: fresh work in a new child Git worktree (omit `--repo` for same-project Git work; pass `--repo` from a bot home or folder workspace; use `--worktree <selector>` without `--repo` to reuse an existing workspace; use `--worktree current` only outside a bot home).
- `--agent <agent>`: user-named agent, or your own agent on the same host. Omit `--model` unless explicitly requested.
- `--item <n>`: links every worker (including reviewers) to its bot item.
- `--environment local` for local starts, or `--on <server>` for paired servers (see the `place-remote` card).

## Recommended spec shape

Write multiline specs to a file and pass `--spec-file <path>` (avoid heredocs). Use four headings:

```text
Goal: <one sentence stating the outcome>
Why: <one or two sentences of context for trade-offs>
Done means: <checkable completion criteria>
Stops to avoid: <what not to pause or ask about>
```

## After starting

Start independent workers in one shell command, follow any `next` action in the receipt, and end your turn. Knotport wakes you when mail arrives; do not poll or read through a worker's terminal.
