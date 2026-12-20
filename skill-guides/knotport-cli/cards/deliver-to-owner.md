---
name: deliver-to-owner
topic: knotport-cli
summary: Handing finished work to the owner with bot item deliver, setting Needs you with --intent, and keeping deliverable ownership on the item.
---

# Deliver to owner

## Ownership follows the item

The bot holding the item owns delivery to the owner, not the pull request. When a worker has finished and the branch is ready, push or open the PR yourself if needed; start another worker only when more code work is required.

## Handing over finished work

Deliver completed results against the item's `done means` checklist:

```text
knotport bot item deliver <n> --summary '<what changed, where, how to verify>' --maturity <local-only|pushed|pr-open|merged|none>
```

Run `knotport bot item deliver --help` for optional `--commit`, `--branch`, `--file`, and `--ask` flags.

- Set `--maturity` honestly (`local-only` if unpushed, `none` for non-code deliverables).
- Each delivery creates a new revision (`v1`, `v2`, ...) and moves the item to Needs you with Accept and Request changes actions.
- Any later commit, worker, PR, or attachment invalidates earlier acceptance, so deliver again after changes.

## Never close deliverables before owner acceptance

- Do not close a deliverable with `bot item done <n>` or `--status done` before the owner accepts it: Knotport refuses with `owner_acceptance_required`, and `--force` does not bypass acceptance. An open PR also blocks close until merged.
- Only pure lookups explicitly marked `--self-closing` (with no worker, PR, or attachment) may close themselves.

## Asking for verification or a decision without delivering

When you need a check or choice before work is finished, set Needs you with `--intent`:

```text
knotport bot item set <n> --status needs-you --intent <verify|decision> --comment '<short context>' --ask '<question ending in ?>'
```

- Use `--intent verify` when an answer returns the item to In progress; use `--intent decision` to authorize a choice (add `--option` and `--recommended` as needed).
- Outside Items, name the work in plain words from the item title rather than using only an item number or hash.
