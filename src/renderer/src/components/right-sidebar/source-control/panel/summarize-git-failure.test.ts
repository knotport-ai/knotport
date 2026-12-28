import { describe, expect, it } from 'vitest'
import { summarizeGitFailure } from './summarize-git-failure'

describe('summarizeGitFailure', () => {
  it('keeps rejected push, error, and pull hint lines from an IPC-wrapped five-line git stderr', () => {
    const wrapped = new Error(
      [
        "Error invoking remote method 'projects:pushCompanionMember': Error: To ../remote.git",
        ' ! [rejected]        main -> main (fetch first)',
        "error: failed to push some refs to '../remote.git'",
        'hint: Updates were rejected because the remote contains work that you do not',
        "hint: … 'git pull' before pushing again."
      ].join('\n')
    )

    expect(summarizeGitFailure(wrapped)).toBe(
      [
        ' ! [rejected]        main -> main (fetch first)',
        "error: failed to push some refs to '../remote.git'",
        'hint: Updates were rejected because the remote contains work that you do not',
        "hint: … 'git pull' before pushing again."
      ].join('\n')
    )
  })

  it('keeps the trailing failure lines of a pre-commit hook when progress output comes first', () => {
    const wrapped = new Error(
      [
        "Error invoking remote method 'projects:commitCompanionMember': Error: [STARTED] Preparing lint-staged...",
        '[COMPLETED] Preparing lint-staged...',
        '[STARTED] Hiding unstaged changes to partially staged files...',
        '[COMPLETED] Hiding unstaged changes to partially staged files...',
        '[STARTED] Running tasks for staged files...',
        '[STARTED] eslint --max-warnings=0',
        '[FAILED] eslint --max-warnings=0 [FAILED]',
        'husky - pre-commit script failed (code 1)'
      ].join('\n')
    )

    const summary = summarizeGitFailure(wrapped)
    expect(summary).toContain('husky - pre-commit script failed (code 1)')
    expect(summary).toContain('[FAILED] eslint --max-warnings=0 [FAILED]')
    expect(summary).not.toContain('Preparing lint-staged')
    expect(summary.endsWith('\n…')).toBe(true)
  })

  it('drops a leading Linux Command failed line', () => {
    const linuxErr = new Error(
      [
        "Error invoking remote method 'projects:commitCompanionMember': Error: Command failed: git commit -m 'feat: test'",
        "fatal: Unable to create '/repo/.git/index.lock': File exists."
      ].join('\n')
    )

    const summary = summarizeGitFailure(linuxErr)
    expect(summary).toBe("fatal: Unable to create '/repo/.git/index.lock': File exists.")
    expect(summary).not.toContain('Command failed:')
  })

  it('redacts embedded credentials in remote URLs', () => {
    const wrapped = new Error(
      [
        "Error invoking remote method 'projects:pushCompanionMember': Error: To https://alice:ghp_secret12345678901234567890@github.com/org/repo.git",
        ' ! [rejected]        main -> main (fetch first)',
        "error: failed to push some refs to 'https://alice:ghp_secret12345678901234567890@github.com/org/repo.git'"
      ].join('\n')
    )

    const summary = summarizeGitFailure(wrapped)
    expect(summary).toContain(
      "error: failed to push some refs to 'https://[redacted-credential]@github.com/org/repo.git'"
    )
    expect(summary).not.toContain('alice')
    expect(summary).not.toContain('ghp_secret12345678901234567890')
  })

  it('caps over-long output by lines and characters and ends with an ellipsis line', () => {
    const manyHints = new Error(
      Array.from({ length: 12 }, (_, idx) => `hint: line ${idx + 1} ${'x'.repeat(80)}`).join('\n')
    )
    const summary = summarizeGitFailure(manyHints)
    expect(summary.length).toBeLessThanOrEqual(600)
    expect(summary.endsWith('\n…')).toBe(true)
    expect(summary.split('\n').length).toBeLessThanOrEqual(7)

    const singleHugeLine = new Error(`error: ${'a'.repeat(900)}`)
    const hugeSummary = summarizeGitFailure(singleHugeLine)
    expect(hugeSummary.length).toBeLessThanOrEqual(600)
    expect(hugeSummary.endsWith('\n…')).toBe(true)
  })
})
