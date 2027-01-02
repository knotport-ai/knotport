---
name: deliver-to-owner
topic: knotport-cli
summary: Handing finished work to the owner with bot item deliver, when to ask for acceptance, and asking with Needs you and --intent.
---

# Deliver to owner

## Ownership follows the item

The bot holding the item owns delivery, not the pull request. Handle authorized pushes and PRs yourself. Waiting is for others, never your owner: `--status waiting --waits-on person|event|dependency|time --note '...'` plus a wake with `--item <n>`: `automations watch-pr` or `create --once --on <event>`, else one `create --once --by <time>`; never a recurring (`hourly`, cron) status poll.

## Handing over finished work

A finished errand needs no item: report it, final branches, stash or uncommitted files. Deliver items against `done means`:

```text
knotport bot item deliver <n> --summary '<what changed, where, how to verify>' --maturity <local-only|pushed|pr-open|merged|none>
```

`--help` lists `--commit`, `--branch`, `--file`; `--supersedes <n>` closes the item it replaces.

- Always pass an honest `--maturity` (`none` if no code); PRs the summary names get linked.
- It closes quietly only at `none` or `merged`, with no open PR, worker, wait or question and no ask; else it waits in Needs you. Each delivery is a revision (`v1`, `v2`, ...); on Request changes, deliver again.
- Never use `done` for `deliver`, or while code awaits push, PR or merge approval.

## When to ask for acceptance

- Your owner turned acceptance on: deliveries wait for their Accept; `done` refuses.
- The act is irreversible or outward-facing (merge, release, deploy, email, delete, pay): before it, add `--needs-acceptance --why '<why>'`.

## Asking for a check or a decision

Ask only at a gate: a major choice, sign-in, cost, a non-owner's change, a lost worker or 2 failed tries; start reversible local work unasked. State minor assumptions on delivery; FYIs are `bot item comment`.

```text
knotport bot item set <n> --status needs-you --intent <verify|decision> --comment '<short context>' --ask '<question ending in ?>'
```

- `--intent verify`: they check something; `--intent decision`: they authorize a choice (`--option`, `--recommended`).
- Outside Items, name work by title, not number or hash.
