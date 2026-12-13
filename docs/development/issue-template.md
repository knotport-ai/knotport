# Development issue template

Copy this file to `docs/development/issue-<number>-<short-title>.md`. Use lowercase words separated by hyphens for the title. Replace the prompts with your notes. For a small change, keep the issue details, goal and scope, setup, and acceptance checks. Remove any unused optional sections.

Use the note to prepare a [pull request](../../.github/CONTRIBUTING.md#opening-a-pull-request).

---

# User-facing title

- **Issue** · Link the issue or follow-up that tracks the change.
- **Priority** · Use the issue's priority and give one reason it matters now.
- **Area** · Name the product surface or subsystem.
- **Platforms** · Name the affected OS and architectures, clients, and execution hosts. Include local, remote, SSH, or mobile only where relevant.

## Goal and scope

- **Goal** · State what someone can accomplish and why it matters.
- **Current behavior** · Describe the path they take today, including where it breaks or slows them down.
- **Intended behavior** · Describe the same path after the change. Include empty, loading, and error states when they matter.
- **Minimum scope** · List the smallest observable requirements as `R1`, `R2`, and so on.
- **Out of scope** · Name adjacent behavior or interfaces readers might expect this change to cover.

## Setup and isolation

Start with the [development environment guide](../development.md). Record the tools, platform, profile or host, fixture data, and feature flags needed to reproduce the behavior. For a clean desktop check, use `KNOTPORT_BACKGROUND_LAUNCH=1 pnpm dev:fresh` with synthetic data. Keep real accounts, credentials, and production data out of test profiles and evidence.

## Acceptance checks

Give each check an ID and link it to a requirement. Include the commands or steps, what a reviewer should observe, and the result on each platform you tested. Mark unrun checks explicitly.

| Check | Requirement | Steps and expected result                                                                | Result  |
| ----- | ----------- | ---------------------------------------------------------------------------------------- | ------- |
| C1    | R1          | Start from the documented setup, perform the action, and describe the observable result. | Pending |

Use a focused test where one applies. For visual or interaction changes, attach matching before and after screenshots or a recording with synthetic data. Keep the surrounding page in view and remove sensitive details.

## Decisions and impact (optional)

- **Decision** · Explain the chosen approach, the main alternative, and the trade-off.
- **Components** · Identify affected UI, IPC, services, or shared code.
- **Data and permissions** · Explain changes to stored data, settings, ownership, or authorization. Name any migration and who can invoke it.
- **Compatibility** · State what happens on other platforms, with older clients or servers, and when an optional integration is unavailable.

## Performance and rollback (optional)

- **Performance** · Identify affected hot paths and expected changes to CPU, memory, I/O, or latency. For a measurement, give the baseline, workload, and result.
- **Rollback** · State how to revert or disable the change and what happens to data already written.

## Open questions (optional)

List decisions that need an answer. Note who can answer each one, what evidence is needed, and whether it blocks the change.
