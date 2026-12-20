---
name: start-a-worker
topic: knotport-orchestration
summary: When to delegate vs handle directly, placement flags, and the four-heading spec shape.
---

# Start a worker

## Delegate vs handle directly

- Start a worker for code edits, builds, tests, parallel parts, or investigation that would bloat context.
- Handle lookups, status checks, read-only inspection, and verifying delivered results directly.
- Bot home holds notes, not code or specs: edits, builds, and tests run in a worker worktree.

## Key decision flags

Run `knotport orchestration worker-start --help` for the full option list. The flags that shape placement and ownership are:

- `--worktree new-child --repo <project>`: fresh work in a new child Git worktree (omit `--repo` for same-project Git work; pass `--repo` from a bot home or folder workspace; use `--worktree <selector>` without `--repo` to reuse an existing workspace; use `--worktree current` only outside a bot home).
- `--agent <agent>`: user-named agent, or your own agent on the same host. Omit `--model` unless explicitly requested.
- `--item <n>`: links every worker (including reviewers) to its bot item.
- `--environment local` for local starts, or `--on <server>` for paired servers (see the `place-remote` card).

## Recommended spec shape

Write multiline specs to `$(mktemp /tmp/worker-spec-XXXXXX.md)` (never under bot home) and pass `--spec-file` (avoid heredocs). Use four headings:

```text
Goal: <one sentence stating the outcome>
Why: <one or two sentences of context for trade-offs>
Done means: <checkable completion criteria>
Stops to avoid: <what not to pause or ask about>
```

## After starting

Start independent workers in one shell command, follow any `next` action in the receipt, and end your turn. Knotport wakes you when mail arrives; do not poll or read through a worker's terminal.
