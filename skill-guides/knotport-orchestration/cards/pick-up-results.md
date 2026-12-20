---
name: pick-up-results
topic: knotport-orchestration
summary: Reading worker_done and shared records, verifying against Done means, and handling failed checks.
---

# Pick up results

## Inspect shared state first

When a worker reports `worker_done` (or finishes), read the records both sides share before sending mail:

- Read the linked bot item (`knotport bot item show <n>`) if one exists.
- Inspect Dispatch state and liveness with `knotport orchestration worker-show --dispatch <id>`.
- Read incremental output with `knotport orchestration worker-read --dispatch <id> [--cursor <c>]`.

## Settlement and verification

- `worker_done` settles the Dispatch and its Task: `succeeded` completes the Task even when findings report problems; `failed` fails it (do not mark a failed report completed).
- A worker finishing is not item completion. Verify the worker's reported evidence, diff, and check results against every criterion under `Done means`. Rerun checks when there are gaps or contradictions.
- Save durable worker summaries or artifacts on the item with `knotport bot item comment <n>`.

## Handling failed checks and escalations

- If a check fails or `Done means` is unmet, send the specific failing checks and concrete feedback back to the worker via `knotport orchestration send --to dispatch:<id>` (or retry a failed attempt with `worker-start --task <task_id> --retry-of <dispatch_id>`).
- Bound retries to 3 attempts. If failures persist after the retry bound or require a product decision, move the item to `needs-you` with the failure summaries and clear options for the owner.
- For an `escalation` with `stopReason: lost`, check `worker-show` first. If liveness is `unverifiable`, stop automatic recovery and report the uncertainty rather than starting a second worker.

## Mail discipline

Reserve `ask`, `reply`, and `send` for blocking decisions, authorization, or follow-up code work—not routine status checks. Once verified, deliver to the owner (see `deliver-to-owner`) or start the next dependent task.
