---
name: deliver-to-owner
topic: knotport-cli
summary: Handing finished work to the owner with bot item deliver, when to ask for acceptance, and asking with Needs you and --intent.
---

# Deliver to owner

## Ownership follows the item

The bot holding the item owns delivery, not the pull request. Handle authorized pushes and PRs yourself. For external waits, set a wakeup and `--status waiting --note '...'`.

## Handing over finished work

A finished errand needs no item: report it, final branches and stash or uncommitted files. Deliver items against `done means`:

```text
knotport bot item deliver <n> --summary '<what changed, where, how to verify>' --maturity <local-only|pushed|pr-open|merged|none>
```

`--help` lists `--commit`, `--branch`, `--file`; `--supersedes <n>` closes the item it replaces.

- Set `--maturity` honestly: `none` for non-code; `local-only` (unpushed) waits in Needs you for push, PR or Accept.
- Each delivery is the item's next revision (`v1`, `v2`, ...) and closes the item quietly. If they Request changes, deliver again on it.
- An open PR, worker or wait keeps the item open: finish that, then `bot item done <n>`. Never use `done` for `deliver`, or while code awaits push, PR or merge approval.

## When to ask for acceptance

- Your owner turned acceptance on: deliveries wait for their Accept, and `done` refuses with `owner_acceptance_required`.
- The act is irreversible or outward-facing (merge, release, deploy, email, delete, pay): before it, add `--needs-acceptance --why '<why>'`.

## Asking for a check or a decision

Ask only when blocked: a major choice, sign-in, a non-owner's change request, a lost worker or 2 failed tries. State minor assumptions on delivery. FYIs and milestones are `bot item comment`.

```text
knotport bot item set <n> --status needs-you --intent <verify|decision> --comment '<short context>' --ask '<question ending in ?>'
```

- `--intent verify`: they check something; `--intent decision`: they authorize a choice (`--option`, `--recommended`).
- Outside Items, name work by title, not number or hash.
