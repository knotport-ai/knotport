import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('main-push workflow contract', () => {
  it('gives every push its own run, so no push range is dropped', () => {
    const workflow = readFileSync(
      new URL('../../../../.github/workflows/main-push-lint.yml', import.meta.url),
      'utf8'
    )
    expect(workflow).not.toMatch(/^\s*concurrency:/m)
    expect(workflow).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]$/m)
    expect(workflow).toContain('BEFORE_SHA: ${{ github.event.before }}')
  })

  it('plans on the bare runner and installs dependencies only when there is something to lint', () => {
    const workflow = readFileSync(
      new URL('../../../../.github/workflows/main-push-lint.yml', import.meta.url),
      'utf8'
    )
    const steps = workflow
      .slice(workflow.indexOf('    steps:'))
      .split(/\n {6}- /)
      .slice(1)
    expect(steps.map((step) => step.split('\n')[0])).toEqual([
      'uses: actions/checkout@v6',
      'name: Plan what this push lints',
      "if: steps.plan.outputs.lint == 'true'",
      'name: Lint files this push changed'
    ])
    expect(steps[1]).toContain('run: node config/scripts/ci/main-push-lint/plan-main-push-lint.mjs')
    expect(steps[2]).toContain('uses: ./.github/actions/install-node-dependencies')
    expect(steps[3]).toContain("if: steps.plan.outputs.lint == 'true'")
  })
})
