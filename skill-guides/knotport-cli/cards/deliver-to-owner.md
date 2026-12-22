---
name: deliver-to-owner
topic: knotport-cli
summary: Handing finished work to the owner with bot item deliver, when to ask for acceptance, and asking with Needs you and --intent.
---

# Deliver to owner

## Ownership follows the item

The bot holding the item owns delivery to the owner, not the pull request. Handle authorized pushes and PRs yourself. For external waits arrange a wakeup, set `--status waiting --note '...'`, then resume with `--status in-progress`.

## Handing over finished work

Deliver completed results against the item's `done means` checklist:

```text
knotport bot item deliver <n> --summary '<what changed, where, how to verify>' --maturity <local-only|pushed|pr-open|merged|none>
```

`--help` lists `--commit`, `--branch` and `--file`; `--supersedes <n>` closes another open item this one replaces.

- Set `--maturity` honestly (`local-only` if unpushed, `none` for non-code deliverables).
- Each delivery is the item's next revision (`v1`, `v2`, ...) and closes the item without asking your owner. If they Request changes, deliver again on the same item.
- With a PR, worker or wait still open the item stays open: finish that, then `bot item done <n>`. Never use `done` instead of `deliver`: it leaves no summary or revision.

## When to ask for acceptance

- Your owner turned acceptance on: deliveries wait in Needs you for their Accept, and `done` refuses with `owner_acceptance_required`.
- The result is irreversible or outward-facing (publish, send, delete, pay): before the act, add `--needs-acceptance --why '<why>'`.

## Asking for a check or a decision

Only when you cannot go on without the answer, put it on the item:

```text
knotport bot item set <n> --status needs-you --intent <verify|decision> --comment '<short context>' --ask '<question ending in ?>'
```

- Use `--intent verify` when an answer returns the item to In progress; use `--intent decision` to authorize a choice (add `--option` and `--recommended` as needed).
- Outside Items, name the work in plain words from the item title rather than using only an item number or hash.
