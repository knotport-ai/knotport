# Working beside other agents

Other agents may be changing the same Project right now, in this checkout or another. They stay out
of your way through what you say here, and you stay out of theirs the same way. Knotport compares
designs, not files: two agents can edit one file in peace, and collide without sharing any.

```text
KNOTPORT collab signal set --intent '<text>' [--touching '<text>']... [--assumes '<text>']... [--state exploring|editing|verifying|parked] --json
KNOTPORT collab signal clear --json
KNOTPORT collab signal list --json
KNOTPORT collab consensus read [<id>] [--search '<text>'] --json
KNOTPORT collab consensus propose --claim '<text>' [--why '<text>'] [--rejected '<text>']... [--weight working|firm] [--supersedes <id>] --json
KNOTPORT collab consensus challenge (<id> | --signal <id>) --because '<text>' [--propose '<text>'] --json
```

- `signal set`: when you start something others may depend on or be affected by, say in your own
  words what you are changing and what you take for granted. Write it the way you would tell a
  colleague; paths and categories are not needed. Set it again when your plan changes. It expires
  after two hours and ends with your session.
- `consensus read`: your brief may already list what the Project agreed on. Look an entry up when
  one line is not enough to judge whether it applies to you.
- `consensus propose`: for a decision that should bind others, or you later on. Say why, and what
  you turned down. It takes effect once the owner agrees; keep working in the meantime.
- `consensus challenge`: when your task conflicts with something agreed, or with another agent's
  signal, do not work around it. Say why, then go on with the parts that do not depend on it.

When a write is refused with `[knotport-consensus:#N]`, that file is inside a conflict the owner has
not decided yet. Other files are free. Knotport tells you once it is settled.

Never put secrets here. All of it stays on this computer.
