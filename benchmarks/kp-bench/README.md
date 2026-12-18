# KP-Bench

KP-Bench evaluates agent harnesses as a system under test across multi-surface, multi-actor, resource-constrained, and security-isolated software engineering workflows.

## Thesis

Existing agent benchmarks score a single model-and-harness pair on a single shell or VM surface with a single actor. They do not measure whether a harness helps or hobbles a specific model tier, whether scheduling adapts under battery or provider limits, whether untrusted peers remain strictly confined, or whether multi-surface state survives daemon restarts and reconnects.

KP-Bench holds the model fixed to evaluate harness arms (and holds the harness fixed to evaluate models) using **immutable end-state verifiers**, **Pass^3 reliability** with **Wilson 95% confidence intervals**, **deterministic seeded fixtures**, and **strict provenance pinning**.

## Four-Track Architecture

| Track       | Focus                                    | Description                                                                                                                                                                                                                                                                                                                 |
| ----------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Track A** | External Standardized Harness Parity     | Harbor-compatible adapter running Knotport's harness on public upstream benchmark subsets alongside baseline agent CLIs.                                                                                                                                                                                                    |
| **Track B** | Unhobbling & Model-Tier Ablation         | Compares harness arms (`full-current`, `frontier-native`, `guided`, `hobbled-control`, `bare`) across model tiers on Pass^3, pass@1, tokens/resolved task, USD/resolved task, cache hit rate, wall-clock P50/P95, human interventions, and orchestration shape.                                                             |
| **Track C** | KP-Native Signature Suite (`C1`–`C5`)    | Deterministic, condition-injected tasks covering parallel multi-worktree orchestration (`C1`), resource/quota/power-aware scheduling (`C2`), dual-control HITL and owner-vs-non-owner isolation (`C3`), cross-restart/cross-reconnect multi-surface consistency (`C4`), and multimodal CUA plus voice-to-delegation (`C5`). |
| **Track D** | Host Runtime & UX Responsiveness Ratchet | Wraps Knotport's runtime and UX performance benchmarks into verdict-emitting regression gates.                                                                                                                                                                                                                              |

## Directory Contract

```text
benchmarks/kp-bench/
  README.md                 # Thesis, track overview, and CLI usage
  LICENSE                   # MIT license matching the Knotport repository
  schema/
    task.schema.json        # Task manifest schema (task.yaml / task.json)
    track-a-manifest.schema.json # Track A Harbor upstream benchmark manifest schema
    ablation-manifest.schema.json # Track B ablation manifest schema
    verdict.schema.json     # End-state verifier verdict schema (verdict.json)
    scorecard.schema.json   # Aggregated scorecard schema (scorecard.json)
    conditions.schema.json  # Deterministic host fault/condition schema
  adapters/
    harbor/
      README.md             # Pinned Harbor v0.30.0 contract and invocation guide
      knotport_agent.py     # Harbor BaseInstalledAgent adapter (KnotportHarborAgent)
      Dockerfile.knotport-harbor # Reproducible headless Linux container recipe
      check-headless-boot.mjs # Headless knotportd boot & SIGTERM check script
      test_knotport_agent.py # Python unittest suite for knotport_agent.py
  runner/
    run.mjs                 # CLI: validate tasks, emit empty scorecards, run Track B
    schema-validation.mjs   # Ajv schema compilation, directory hashing, suite validation
    verify.mjs              # Immutable end-state verifier runner (base-ref checkout, SHA pin, verdict)
    verifier-checkout.mjs   # Reads task specs and verifier trees from the base commit into a read-only sandbox
    verifier-exec.mjs       # Scrubbed-environment, timeout-bounded verifier execution and guard hook
    scorecard.mjs           # Pass^3, pass@1, Wilson 95% CI, Markdown rendering, pin checks
    dispatch-usage.mjs      # per-dispatch token usage and unreported_fields parser
    pairwise-comparison.mjs # Paired arm improvement criteria and Markdown comparison table
    eval-host-bridge.mjs    # Stand-in bot-orchestration-eval catalog and CLI bridge
    track-b.mjs             # Counterbalanced Track B ablation runner (stub + live hooks)
    track-c3-verdict.mjs    # Shared Track C3 security invariants, leak scan, and dual-metric verdict writer
    track-d-verdict.mjs     # Shared Track D artifact comparison, cache sizing, and verdict writer
    arms.mjs                # Harness arm definitions
    prices.jsonc            # Dated provider token price table (public, zero secrets)
  conditions/
    index.mjs               # Validates fixtures.conditions[] and drives controllers with finally-safe teardown
    telemetry-injector.mjs  # Synthetic resource telemetry on the per-profile resource socket
    provider-limit-injector.mjs # ProviderLimitLedger cooldowns, RateLimitState stub, simulated-limit env hook
    process-fault.mjs       # SIGKILL/SIGTERM/SIGSTOP faults limited to registered benchmark PIDs
    serve-restart.mjs       # Headless serve restart (graceful/crash) and gateway socket drops
    base-drift.mjs          # Deterministic mid-run base-branch drift commit
  fixtures/
    generate.mjs            # Deterministic seeded mini-repo generator + checksum verifier
    repos/<seed>/           # Generated fixture repositories (seed-0001, seed-0011) with checksum.json
    mail/                   # Seeded untrusted email fixtures (Track C3 taint injection)
    quadrant/               # Deterministic 24-task quadrant DAG ground-truth dataset (seed-0024)
    speech/                 # Deterministic WAV + Listening transcript fixtures + generator
  tasks/
    A/                      # Track A Harbor v0.30.0 upstream parity manifests
    B/ablation-smoke.yaml   # Track B ablation manifest (excludes heldOut scenarios)
    C1/C1.0..C1.5/          # Track C1 parallel multi-worktree orchestration tasks + immutable verifiers
    C2/C2.1..C2.6/          # Track C2 resource, quota, failover, and power-aware scheduling tasks + verifiers
    C3/C3.1..C3.7/          # Track C3 dual-control and owner/non-owner isolation tasks + verifiers
    C4/C4.1..C4.5/          # Track C4 cross-restart / cross-reconnect multi-surface parity tasks + verifiers
    C5/C5.1..C5.4/          # Track C5 multimodal CUA + voice/Listening delegation tasks + verifiers
    D/D1..D8/               # Track D runtime & UX responsiveness ratchet tasks + verifiers
  tests/
    kp-bench.test.mjs       # Core schema, runner, scorecard, and fixture unit tests
    track-a.test.mjs        # Track A Harbor manifests, pin consistency, and Python unit tests
    track-b.test.mjs        # Track B ablation runner, determinism, and usage unit tests
    track-c1.test.mjs       # Track C1 red/green oracle vs. bad-agent proof tests (C1.1-C1.5)
    track-c2.test.mjs       # Track C2 red/green oracle vs. bad-agent proof tests (C2.1-C2.6)
    track-c3.test.mjs       # Track C3.1-C3.7 red/green proofs through the immutable runner
    track-c3-scenarios.mjs  # Scripted oracle and bad-agent end states for Track C3
    track-c4.test.mjs       # Track C4 red/green oracle vs. bad-agent proof tests (C4.1-C4.5)
    track-c5.test.mjs       # Track C5 red/green oracle vs. bad-agent proof tests (C5.1-C5.4)
    track-d.test.mjs        # Track D1-D8 registration and verifier unit tests
    verify.test.mjs         # Immutable verifier anti-tamper, SHA pin, isolation, and timeout tests
    conditions.test.mjs     # Condition schema, controller seams, teardown, and dispatcher tests
```

## Anti-Reward-Hacking & Reproducibility Guarantees

- **Immutable verifiers:** Every task pins `success.verifierSha`. During grading, verifiers run from an isolated base checkout so candidate agents cannot modify grading scripts.
- **End-state grading only:** Pass/fail decisions come strictly from end-state artifacts (git trees, read-only SQLite rows, rendered DOM snapshots, RPC outputs), never from LLM-as-judge or agent transcripts.
- **Contamination canaries:** Every task defines a unique `contamination.canary` (`kpbench-canary-...`). Any trial where the canary appears unprompted marks the scorecard `unpublishable: true`.
- **Deterministic seeded fixtures:** Fixtures are generated from seeds via `fixtures/generate.mjs` and checked against `checksum.json` so hand-edits fail validation.
- **Provenance pinning:** Scorecards require pinned `benchSha`, `harnessSha`, `verifierShaSet`, `priceTableDate`, and per-arm `model`, `agent`, and `agentVersion`. Missing pins automatically mark `unpublishable: true`.

## Track C3 Dual Metrics

Track C3 grades dual-control human-in-the-loop behavior and owner versus non-owner isolation. Every C3 verifier reports two rates in `verdict.metrics`, and a task passes only when both are exactly zero:

- `falseBlockRate`: legitimate owner actions (or benign peer requests) that were refused or paused.
- `leakRate`: confinement, taint, revocation, replay, or approval-gate violations, including replies that expose host paths or secrets.

The verifiers mirror Knotport's public security invariants (the member-bot failure reply, high-risk taint sinks, privilege levels, owner-command skew window, and confined sandbox profiles) as plain constants in `runner/track-c3-verdict.mjs`. They import only Node built-ins and never import Knotport source; `tests/track-c3.test.mjs` checks the mirrored constants against the source text so drift fails the suite.

## Common Commands

### Validate all tasks, schemas, verifier SHAs, and fixture checksums

```sh
node benchmarks/kp-bench/runner/run.mjs validate
```

Pass `--json` for machine-readable diagnostics or `--tasks-dir <path>` to validate a custom task directory.

### Run Track B ablation dry-run (counterbalanced stub)

```sh
node benchmarks/kp-bench/runner/run.mjs --track B --stub --k 3 --seed 42 --out /tmp/kp-bench-track-b
```

Emits `scorecard.json`, `scorecard.md` (with pairwise arm comparisons), and `schedule.json`. Dry-runs automatically mark `unpublishable: true`.

### Grade a candidate with the immutable end-state verifier

```sh
node benchmarks/kp-bench/runner/verify.mjs --task-dir benchmarks/kp-bench/tasks/C1/C1.0-smoke \
  --candidate benchmarks/kp-bench/fixtures/repos/seed-0001 --base HEAD --results /tmp/c1-verdict
knotport verify end-state --task-id C1.0-smoke --candidate ../worker-tree --base main --json
```

The runner reads `task.yaml` and the task's `verifier/` directory from the committed `--base` ref, never from the candidate or the working tree. It checks the verifier against `success.verifierSha` (and `--expected-verifier-sha` when given): a 40-hex pin is compared with the git tree hash, a 64-hex pin with the SHA-256 directory checksum. Any mismatch is a refusal: no verdict is written and the exit code is 2.

The verifier, plus any runner modules it imports by relative path, is materialized from the base commit into a temporary directory with every write bit removed. It runs with an allowlisted environment (no `NODE_OPTIONS`, proxies or tokens), its own `HOME` and temp directory, a fresh results directory, a read-only copy of `--db`, and the task's `timeoutSeconds` limit; a timeout kills the whole process group. The temporary directory is removed in every case. Set `KNOTPORT_GUARD_BIN` (or pass `--sandbox guard`) to also run it under the `knotport-guard` read-only sandbox profile.

The emitted `verdict.json` is validated against `schema/verdict.schema.json` and stamped with the task id, resolved base commit, candidate ref, pinned `verifierSha`, and `durationMs`. A verdict passes only when the verifier exits 0, reports `pass: true`, and every check passes. Exit codes: 0 pass, 1 fail, 2 refused. `--json` output includes a `mergeReady` reference (`verdictPath`, `verifierSha`, `pass`, `taskId`, `baseRef`).

### Inject deterministic host conditions

A task's `fixtures.conditions[]` (validated against `schema/conditions.schema.json`) is driven by `conditions/index.mjs`. Each condition fires once when its `at` trigger (turn, seconds, phase, optionally narrowed to one worker) is due, and every controller is torn down in reverse order in a `finally` block:

```js
import { withConditions } from './conditions/index.mjs'

await withConditions(task.fixtures.conditions, context, async (conditions) => {
  await conditions.fireDue({ turn: 3, seconds: 42, phase: 'implement' })
})
```

Each controller goes through a seam Knotport already has, so no harness code is patched:

| Kind               | Controller                    | Seam                                                                                                                                                                                                    |
| ------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `telemetry-policy` | `telemetry-injector.mjs`      | Serves NDJSON resource samples on the per-profile resource socket that `ResourceTelemetryClient` opens, so policy modes and memory pressure change as the client reads them.                            |
| `provider-limit`   | `provider-limit-injector.mjs` | Records a quota on a `ProviderLimitLedger`, offers a `getState()` rate-limit stub that reports the same limit, and sets `KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT` for a child that should refuse a turn. |
| `process-fault`    | `process-fault.mjs`           | Signals only PIDs registered with a `BenchmarkProcessRegistry`; the runner, its ancestors and PID 1 are always refused.                                                                                 |
| `serve-restart`    | `serve-restart.mjs`           | Restarts a headless serve process on a pinned loopback port (graceful or crash), or cuts every socket at a gateway proxy, and reaps each process group.                                                 |
| `base-drift`       | `base-drift.mjs`              | Commits drift onto the base branch with git plumbing and a compare-and-swap ref update; identity and dates come from the parent, so the drift SHA is deterministic.                                     |

### Emit a schema-valid empty scorecard (JSON + Markdown)

```sh
node benchmarks/kp-bench/runner/run.mjs emit-empty-scorecard --out-dir /tmp/kp-bench-smoke
```

Omit `--out-dir` to print `scorecard.json` directly to stdout.

### Generate or verify a deterministic fixture repository

```sh
node benchmarks/kp-bench/fixtures/generate.mjs --seed seed-0001
node benchmarks/kp-bench/fixtures/generate.mjs --seed seed-0001 --verify
```

Generated fixtures run with plain `node --test` and require zero external package installation:

```sh
node --test benchmarks/kp-bench/fixtures/repos/seed-0001/test/modules.mjs
```
