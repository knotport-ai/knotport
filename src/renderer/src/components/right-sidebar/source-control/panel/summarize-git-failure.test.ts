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

  it('keeps the trailing failure lines of a pre-commit hook and puts the ellipsis at the top where cut', () => {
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
    expect(summary.startsWith('…\n')).toBe(true)
    expect(summary.endsWith('husky - pre-commit script failed (code 1)')).toBe(true)
    expect(summary).toContain('[FAILED] eslint --max-warnings=0 [FAILED]')
    expect(summary).not.toContain('Preparing lint-staged')
  })

  it('never drops the last line in tail mode when kept lines hit the 599-600 char boundary', () => {
    const failureLine = 'husky - pre-commit script failed (code 1)' // 41 chars
    // 5 lines of 111 chars + 5 newlines + 41 chars = 601; 5 lines of 110 + 5 newlines + 41 = 596 ->
    // pick 111*5 + 4 + 1 + 41 = 601 -> pick 110 + 111*4 + 5 + 41 = 600 chars exactly across 6 kept lines!
    const keptFive = [
      `step 1 ${'a'.repeat(103)}`, // 110 chars
      `step 2 ${'b'.repeat(104)}`, // 111 chars
      `step 3 ${'c'.repeat(104)}`, // 111 chars
      `step 4 ${'d'.repeat(104)}`, // 111 chars
      `step 5 ${'e'.repeat(104)}` // 111 chars
    ]
    // 110 + 111*4 + 41 + 5 newlines = 600 chars; one extra early line triggers cut = true
    const hookErr = new Error(['earlier line cut off', ...keptFive, failureLine].join('\n'))

    const summary = summarizeGitFailure(hookErr)
    expect(summary.startsWith('…\n')).toBe(true)
    expect(summary.endsWith(failureLine)).toBe(true)
    expect(summary.length).toBeLessThanOrEqual(600)
    expect(summary).not.toContain('step 1 ')
    expect(summary).toContain('step 5 ')
  })

  it('keeps the end of a single very long last line in tail mode without leaking half a secret', () => {
    const secret = 'ghp_secret12345678901234567890'
    const tailFailure = 'FINAL_HOOK_FAILURE_REASON (exit 1)'
    const hugeLine = `${'p'.repeat(400)} https://alice:${secret}@github.com/org/repo.git ${'q'.repeat(300)} ${tailFailure}`
    const summary = summarizeGitFailure(new Error(hugeLine))
    expect(summary.startsWith('…\n')).toBe(true)
    expect(summary.endsWith(tailFailure)).toBe(true)
    expect(summary.length).toBeLessThanOrEqual(600)
    expect(summary).not.toContain(secret)
    expect(summary).not.toContain('alice')
  })

  it('keeps ! and error: lines ahead of many remote: lines and skips bare remote: lines (GH013 push protection)', () => {
    const gh013 = new Error(
      [
        "Error invoking remote method 'projects:pushCompanionMember': Error: To https://github.com/org/repo.git",
        'remote: error: GH013: Repository rule violations found for refs/heads/main.',
        'remote:',
        'remote: - GITHUB PUSH PROTECTION',
        'remote:   Resolve the following violations before pushing again',
        'remote:',
        'remote:   - Push cannot contain secrets',
        'remote:',
        'remote:     locations: config.ts:12',
        ' ! [remote rejected] main -> main (push declined due to repository rule violations)',
        "error: failed to push some refs to 'https://github.com/org/repo.git'"
      ].join('\n')
    )

    const summary = summarizeGitFailure(gh013)
    expect(summary).toContain(
      'remote: error: GH013: Repository rule violations found for refs/heads/main.'
    )
    expect(summary).toContain('remote:   - Push cannot contain secrets')
    expect(summary).toContain(
      ' ! [remote rejected] main -> main (push declined due to repository rule violations)'
    )
    expect(summary).toContain(
      "error: failed to push some refs to 'https://github.com/org/repo.git'"
    )
    expect(summary.split('\n')).not.toContain('remote:')
    expect(summary.endsWith('\n…')).toBe(true)

    // Original order preserved: remote: violation appears before ! [remote rejected] and error:
    expect(summary.indexOf('Push cannot contain secrets')).toBeLessThan(
      summary.indexOf('! [remote rejected]')
    )
    expect(summary.indexOf('! [remote rejected]')).toBeLessThan(
      summary.indexOf('error: failed to push')
    )

    // Many noisy remote: lines before ! [remote rejected] still preserve ! and error:
    const noisyRemote = new Error(
      [
        ...Array.from({ length: 8 }, (_, idx) => `remote: Checking policy ${idx + 1}...`),
        ' ! [remote rejected] main -> main (pre-receive hook declined)',
        "error: failed to push some refs to 'origin'"
      ].join('\n')
    )
    const noisySummary = summarizeGitFailure(noisyRemote)
    expect(noisySummary).toContain(' ! [remote rejected] main -> main (pre-receive hook declined)')
    expect(noisySummary).toContain("error: failed to push some refs to 'origin'")
    expect(noisySummary).toContain('remote: Checking policy 1...')
    expect(noisySummary).not.toContain('remote: Checking policy 8...')
    expect(noisySummary.endsWith('\n…')).toBe(true)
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

  it('caps over-long marker output by lines and characters and ends with an ellipsis line', () => {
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
