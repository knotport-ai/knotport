---
name: report-status
topic: knotport-cli
summary: Answering status questions from bot item list, worker-show, and worktree ps without starting new workers.
---

# Report status

## Stay read-only

Answer "where are we" questions yourself by reading live state. Do not start a worker, modify item status, or create a new item just to report status.

## Read live records first

Live command output supersedes earlier listings and `MEMORY.md`. Gather only what the question needs (run `--help` on any command for filters and `--json`):

- Items and open asks: `knotport bot item list` (add `--all` for closed items) and `knotport bot item show <n>`.
- Started work and PR links: `knotport bot work list`.
- Live worker state and liveness: `knotport orchestration worker-list` and `knotport orchestration worker-show --dispatch <id>`.
- Active workspaces and branches: `knotport worktree ps --since 7d`.
- Linked pull request checks and review state: `gh pr view`.

## Shape the status reply

- Name each piece of work in plain words from its item title (link `item:<number>` when pointing into Items, rather than using bare numbers or hashes as the only name).
- Group concisely by state: finished or ready for acceptance, in progress (active workers), waiting on an external trigger, and needing the owner's decision or input.
- Report missing evidence or `unverifiable` worker liveness honestly instead of guessing.
- If a status update only updates internal records with no reply owed to a chat or thread, end quietly with `NO_REPLY`.
