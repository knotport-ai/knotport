---
name: ask-and-reply
topic: knotport-orchestration
summary: Using ask, reply, and decision gates cleanly, and knowing when to block versus continue.
---

# Ask, reply, and decision gates

## Asking and replying

- As a dispatched worker, ask a blocking question with `knotport orchestration ask --from <self> --question '...'`, then end your turn; Knotport wakes you when the answer arrives. Do not use a local user prompt that the coordinator cannot see.
- Answer incoming mail with `knotport orchestration reply --id <message_id> --body '...'` (or `--body-file <path>` for multiline text). No `--on` flag is needed when replying to remote mail.
- Process every message in a `check` batch before calling `check` again.
- Write plain, direct answers covering only what was asked; skip filler acknowledgements or thanks.

## Decision gates

- Send `--type decision_gate` when an irreversible action, policy-gated step, or ambiguous product trade-off requires explicit authorization before proceeding.
- Wait for the reply before acting on the gated step. If a coordinator cannot answer from existing owner instructions, it escalates the decision to the user or bot owner.

## When to block vs continue

- Continue without asking when the answer is already in the spec, local repository state, or safe read-only checks, or when the question falls under `Stops to avoid`.
- Block and ask (or send `--type escalation` when the coordinator must act) when required scope is genuinely ambiguous, external or owner approval is needed, or a prerequisite fails in a way you cannot safely resolve.

## Non-blocking updates and delivery failures

- Use `knotport orchestration task-update --note '<status>'` for passive progress (`--type status` without `--item` does not wake a coordinator).
- On a `send` or `reply` error, follow only the recovery printed by the CLI and keep `--body-file` unchanged; do not invent a new message ID.
