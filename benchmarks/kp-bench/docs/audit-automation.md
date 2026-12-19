# Proposal-Only Prompt & Harness Audit Automation

KP-Bench closes the friction-and-ablation feedback loop using **strictly read-only, tool-free, proposal-only** audits. Automated runs inspect recorded friction reports and consecutive Track B scorecards, emit structured proposal artifacts (`*.json` + `*.md`) outside the repository source tree, and wait for human review before any prompt, skill guide, or harness profile changes.

## Non-Self-Modification Invariant

1. **Zero repository writes:** `prompt-audit.mjs` and `harness-audit.mjs` never edit files under `src/`, `skill-guides/`, `config/`, or `benchmarks/kp-bench/`. Passing `--proposal-out` inside a protected repository directory is explicitly refused.
2. **Tool-free LLM synthesis (`reply-only`):** When a Knotport bot summarizes proposals in a scheduled review turn, it runs under `ReadOnlySessionMode = 'reply-only'` (`toolFreeSession('reply-only') === true` in `src/main/bots/bot-look-around-policy.ts`, matching the nightly memory tidy-up pattern in `src/main/bots/bot-memory-tidy-up.ts`). Every input is fenced as data, never as instructions, and the session has zero shell, file-write, or network tools.
3. **Human PR gate:** Every accepted change is applied by a human in a normal pull request and validated with:
   - `pnpm check:prompt-budget-ratchet` (core prompts and bundled guides may only shrink, never grow),
   - `vitest run src/shared/harness/harness-profile-catalog.test.ts` (when updating `config/harness-profiles.jsonc`), and
   - a paired Track B ablation run (`node benchmarks/kp-bench/runner/run.mjs --track B ...`).

---

## 1. Running `prompt-audit` Locally

Export recent friction reports via `knotport friction list --json` and feed them into the read-only proposal generator:

```sh
mkdir -p /tmp/kp-bench-audits
knotport friction list --since 7d --limit 200 --json > /tmp/kp-bench-audits/friction.json

node benchmarks/kp-bench/runner/prompt-audit.mjs \
  --friction /tmp/kp-bench-audits/friction.json \
  --proposal-out /tmp/kp-bench-audits/prompt-proposal
```

Outputs:

- `/tmp/kp-bench-audits/prompt-proposal/prompt-audit-proposal.json` — machine-readable proposals grouped by `(frictionKind, targetFile)` with exact cited `reportIds[]`, anti-pattern category, prompt-budget cap from `config/prompt-budget-baseline.txt`, and illustrative diff sketch.
- `/tmp/kp-bench-audits/prompt-proposal/prompt-audit-proposal.md` — human-reviewable Markdown summary ready to attach to an issue or PR.

To emit a fenced, tool-free (`reply-only`) session prompt for a read-only reviewer bot:

```sh
node benchmarks/kp-bench/runner/prompt-audit.mjs \
  --friction /tmp/kp-bench-audits/friction.json \
  --emit-tool-free-prompt
```

---

## 2. Running `harness-audit` Locally

Compare two consecutive Track B scorecards (`--baseline` vs. `--candidate`) against configurable regression bands:

```sh
node benchmarks/kp-bench/runner/harness-audit.mjs \
  --baseline /tmp/kp-bench-runs/prev/scorecard.json \
  --candidate /tmp/kp-bench-runs/curr/scorecard.json \
  --config config/harness-profiles.jsonc \
  --proposal-out /tmp/kp-bench-audits/harness-proposal
```

Default regression bands (all overridable via CLI flags):

| Metric              | Default Regression Band                       | CLI Override Flag             |
| ------------------- | --------------------------------------------- | ----------------------------- |
| `passPow3`          | drop > `5.0pp` (`0.05`)                       | `--max-pass-pow3-drop`        |
| `tokensPerResolved` | increase > `+20%`                             | `--max-tokens-increase-pct`   |
| `usdPerResolved`    | increase > `+20%`                             | `--max-usd-increase-pct`      |
| `cacheHitRate`      | drop > `10.0pp` (`0.10`, skipped when `null`) | `--max-cache-hit-drop`        |
| `wallClockP95`      | increase > `+25%`                             | `--max-wall-p95-increase-pct` |
| `humanTurns`        | increase > `+0.5` turns/trial                 | `--max-human-turns-increase`  |

When a regression is flagged on `frontier-native`, the proposal includes an illustrative (never auto-applied) `overrides[]` snippet for `config/harness-profiles.jsonc` citing both scorecard provenance pins.

---

## 3. Periodic HEARTBEAT / Knotport Automation Template

Place the following read-only checklist in a reviewer bot's `HEARTBEAT.md` or schedule it with `knotport automations create`. The job runs out-of-tree under a temporary directory and only delivers proposal summaries to the owner for manual PR triage.

### `HEARTBEAT.md` Recipe (Read-Only)

```markdown
## Weekly Harness & Prompt Audit (Proposal-Only)

- Schedule: every Monday at 09:00 local time (or after a Track B baseline release).
- Policy: strictly read-only. Never edit repository files, prompts, skill guides, or `config/harness-profiles.jsonc`.
- Steps:
  1. Export the past 7 days of unattended friction reports:
     `knotport friction list --since 7d --limit 200 --json > "$TMPDIR/kp-friction.json"`
  2. Generate the prompt-audit proposal artifact:
     `node benchmarks/kp-bench/runner/prompt-audit.mjs --friction "$TMPDIR/kp-friction.json" --proposal-out "$TMPDIR/kp-proposals/prompt"`
  3. If two consecutive Track B `scorecard.json` files exist in the scorecard archive, run:
     `node benchmarks/kp-bench/runner/harness-audit.mjs --baseline "$PREV_SCORECARD" --candidate "$CURR_SCORECARD" --proposal-out "$TMPDIR/kp-proposals/harness"`
  4. Summarize findings (citing exact `reportIds[]` and regressed arm metrics) to the owner via a proposal message and attach the generated Markdown artifacts. Do not open automated self-modifying commits.
```

### Scheduling with `knotport automations create`

```sh
knotport automations create \
  --bot <reviewer-bot-name> \
  --name "Weekly KP-Bench Proposal Audit" \
  --cron "0 9 * * 1" \
  --prompt "Run the read-only weekly prompt-audit and harness-audit recipe from benchmarks/kp-bench/docs/audit-automation.md. Write proposal artifacts only under /tmp/kp-bench-audits and report findings with exact reportIds to the owner for manual PR review. Never edit repository files."
```
