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

Run the focused checks in the [development guide](../docs/development.md#verify-a-change) and include their results in the pull request. The source snapshot provides local check scripts and a lint-staged configuration. The install's prepare step runs Husky, which can configure Git's hook path. The snapshot includes no project hook definitions or hosted workflows. Some CI-specific tests require workflow support files that are absent from this snapshot.

Keep credentials, personal data, and private logs out of issues, pull requests, fixtures, and screenshots. Use the repository's private reporting route for suspected security vulnerabilities when it is available.
