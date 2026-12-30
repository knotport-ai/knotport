# Contributing to Knotport

Follow the [development guide](../docs/development.md) to install dependencies and start an isolated development profile.

For a change that needs a development note, use the [issue template](../docs/development/issue-template.md). A short note can cover the goal, scope, setup, and acceptance checks.

## Opening a pull request

- Use a descriptive branch and pull request title, such as `automations/keep-loading-controls-visible`.
- Link the issue or report and describe the user-facing behavior before and after the change.
- Say which platforms and execution hosts you checked. Give the commands and results, and list checks that remain open.
- For a visual or interaction change, attach comparable before and after captures with synthetic data and the surrounding product page visible.
- Describe changes to data, compatibility, permissions, or performance when relevant. Explain how to roll back changes that affect them.

## Local checks and CI

Run the focused checks in the [development guide](../docs/development.md#verify-a-change) and include their results in the pull request. The source snapshot provides local check scripts and a lint-staged configuration. The install's prepare step runs Husky, which can configure Git's hook path. The snapshot includes no project hook definitions. Some CI-specific tests require workflow support files that are absent from this snapshot.

Each pull request shows these results:

| Check                    | Runs locally with                                         |
| ------------------------ | --------------------------------------------------------- |
| Check commit attribution | none                                                      |
| Static Checks            | `pnpm lint:pr`                                            |
| Typecheck                | `pnpm typecheck --checkers=2`                             |
| Tests                    | `KNOTPORT_BALANCE_UNIT_SHARDS=1 pnpm test --maxWorkers=3` |

Tests covers twelve Linux shards and one macOS job. A test file goes to the macOS job when it compares `process.platform` with `'darwin'`, or when `UNDECLARED_MACOS_FILES` in `config/scripts/ci/unit-selection/ci-unit-platforms.mjs` lists it. Every other file runs on Linux. A file runs on one side only, so put a case that needs Linux in its own file. Set `KNOTPORT_UNIT_PLATFORM` to `macos` or `cross-platform` to run one side locally. Each night the macOS Full Tests workflow runs both sides on macOS. A pull request that changes only the README, the changelog, this guide or `docs/` skips the test jobs.

Static Checks skips the lint steps listed in `FAILING_ON_MAIN` in `config/scripts/preflight/changed-checks/run-lint.mjs`, and Tests skips the files in `config/unit-failing-baseline.txt`. Both lists hold failures that `main` already has. Remove an entry when you fix it, and do not add one to get a pull request through.

Keep credentials, personal data, and private logs out of issues, pull requests, fixtures, and screenshots. Use the repository's private reporting route for suspected security vulnerabilities when it is available.
