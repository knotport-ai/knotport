# Fleet Performance Gate (`pnpm perf:fleet-gate`)

The fleet performance gate compares a baseline commit (`OLD`) against a candidate commit (`NEW`) on a ~1,900-workspace synthetic profile using counterbalanced alternating runs.

Implementation: `config/scripts/performance/fleet-gate/run-fleet-gate.mjs`

## Quick Start

```sh
pnpm perf:fleet-gate --old main --new HEAD
```

Direct invocation:

```sh
node config/scripts/performance/fleet-gate/run-fleet-gate.mjs --old <base-ref> --new <candidate-ref>
```

The gate checks out and builds `OLD` and `NEW` in an isolated cache directory, builds or reuses a synthetic fleet seed, runs counterbalanced measurement windows (`OLD`/`NEW` alternating pairs), and writes both JSON and text summary reports.

## CLI Options

| Flag                    | Default                               | Description                                                                                                      |
| ----------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--old <ref>`           | required                              | Baseline git ref (commit SHA, branch, or tag).                                                                   |
| `--new <ref>`           | `HEAD`                                | Candidate git ref to compare against `--old`.                                                                    |
| `--seed <dir>`          | synthetic (`KNOTPORT_FLEET_SEED_DIR`) | Existing seeded user-data directory. When omitted, a synthetic ~1,900-workspace profile is generated and cached. |
| `--runs <even-int>`     | `2`                                   | Number of counterbalanced pairs per arm (must be an even integer `>= 2`).                                        |
| `--settle-ms <ms>`      | `120000`                              | Startup settle wait before opening measurement windows (`1000`–`3600000`).                                       |
| `--window-ms <ms>`      | `30000`                               | Measurement duration for interactive scenarios (`1000`–`3600000`).                                               |
| `--idle-window-ms <ms>` | `60000`                               | Measurement duration for the `idle` window (`1000`–`3600000`).                                                   |
| `--chat-settle-ms <ms>` | `120000`                              | Settle wait for the `chat-memory` scenario (`1000`–`3600000`).                                                   |
| `--soak-hours <hours>`  | `1`                                   | Duration for `app-memory-soak` (`0.25`–`12`).                                                                    |
| `--scenarios <csv>`     | platform default                      | Comma-separated subset of scenarios to run.                                                                      |
| `--out <dir>`           | `<cache>/reports`                     | Output directory for `fleet-gate-<old>-<new>-<ts>.json` and `.txt`.                                              |
| `--force`               | `false`                               | Run even when no hot-path files changed between `--old` and `--new`.                                             |
| `--paths-only`          | `false`                               | Print changed hot-path files between `--old` and `--new` and exit without building.                              |

Packaged app flags (`--old-app`, `--new-app`) are intentionally unsupported because packaged builds do not expose the test store probes required for seeding and telemetry capture.

## Scenarios

Counterbalanced `OLD` vs `NEW` window scenarios (`fleet-gate-scenarios.mjs`):

- `idle`: No user input; enforces idle IPC and store publication ceilings (`outPerSec <= 10`, `noopOutPerSec <= 2`, `pubsPerSec <= 20`, `noopPubsPerSec <= 5`) and combined main+backend idle CPU delta (`<= +0.5%`).
- `typing`: Types continuously into the composer (`10 chars/s`).
- `streaming`: Drives agent status hook bursts across streaming panes (`10` panes at `20 events/s`).
- `switch`: Cycles across workspaces once per second.
- `combined-load`: Runs concurrent background streaming with interactive typing, tracking typing echo P99, renderer busy %, and frames >50 ms.

`NEW`-only scenarios (absolute gates, not paired against `OLD`):

- `burst`: Quits with chats mid-turn, restarts under CPU load, continues active chats, and verifies cold-burst launches succeed without provider ownership refusals.
- `chat-memory`: Captures settled memory usage on Linux (or explicitly when requested via `--scenarios`).
- `app-memory-soak`: Extended memory soak controlled by `--soak-hours`.

When no virtual display (Xvfb on Linux) is available, default scenarios narrow to `idle`, `streaming`, and `burst` (plus `chat-memory` on Linux) because unpainted hidden windows cannot drive interactive focus or click events.

## Verdicts & Exit Codes

A window metric fails when every `NEW` run is worse than every `OLD` run by more than `rel * OLD + abs` (see `METRICS` in `fleet-gate-report.mjs`), or when an idle ceiling is exceeded on `NEW` while `OLD` stays within bounds.

| Exit Code | Result       | Meaning                                                    |
| --------- | ------------ | ---------------------------------------------------------- |
| `0`       | `PASS`       | All scheduled scenarios completed with zero regressions.   |
| `1`       | `FAIL`       | One or more metrics regressed or failed an absolute check. |
| `2`       | `INCOMPLETE` | A probe, launch, or scenario failed to complete reliably.  |

## KP-Bench Track D Integration

KP-Bench registers the fleet performance gate as Track D task `D5-fleet-gate` (`benchmarks/kp-bench/tasks/D/D5-fleet-gate/`). Its verifier consumes the raw `fleet-gate-*.json` artifact and emits a schema-valid `verdict.json`.
