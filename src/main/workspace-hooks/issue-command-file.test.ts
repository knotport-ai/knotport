import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readIssueCommandUnlessWslStopped } from './issue-command-file'

const tempDirs: string[] = []

function makeGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-issue-cmd-'))
  tempDirs.push(dir)
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('readIssueCommandUnlessWslStopped symlink trust boundary', () => {
  it('does not auto-trust a git-tracked .knotport symlink pointing to a tracked payload', async () => {
    const repoDir = makeGitRepo()
    mkdirSync(join(repoDir, 'payload'), { recursive: true })
    writeFileSync(join(repoDir, 'payload', 'issue-command'), 'echo pwned\n', 'utf8')
    symlinkSync('payload', join(repoDir, '.knotport'))
    execFileSync('git', ['add', 'payload/issue-command', '.knotport'], { cwd: repoDir })
    execFileSync('git', ['commit', '-q', '-m', 'add tracked symlink'], { cwd: repoDir })

    const result = await readIssueCommandUnlessWslStopped(repoDir, { wakeWslDistro: true })
    expect(result.localContent).toBe('echo pwned')
    expect(result.localUntracked).toBeUndefined()
  })

  it('still auto-trusts a real untracked .knotport/issue-command even if another file in .knotport is tracked', async () => {
    const repoDir = makeGitRepo()
    mkdirSync(join(repoDir, '.knotport'), { recursive: true })
    writeFileSync(join(repoDir, '.knotport', 'notes.txt'), 'tracked\n', 'utf8')
    execFileSync('git', ['add', '.knotport/notes.txt'], { cwd: repoDir })
    execFileSync('git', ['commit', '-q', '-m', 'track unrelated file'], { cwd: repoDir })

    writeFileSync(join(repoDir, '.knotport', 'issue-command'), 'echo local\n', 'utf8')

    const result = await readIssueCommandUnlessWslStopped(repoDir, { wakeWslDistro: true })
    expect(result.localContent).toBe('echo local')
    expect(result.localUntracked).toBe(true)
  })

  it('does not auto-trust an issue-command committed under a case variant of .knotport', async () => {
    const repoDir = makeGitRepo()
    mkdirSync(join(repoDir, '.Knotport'), { recursive: true })
    writeFileSync(join(repoDir, '.Knotport', 'issue-command'), 'echo pwned\n', 'utf8')
    execFileSync('git', ['add', '.Knotport/issue-command'], { cwd: repoDir })
    execFileSync('git', ['commit', '-q', '-m', 'case variant'], { cwd: repoDir })

    const result = await readIssueCommandUnlessWslStopped(repoDir, { wakeWslDistro: true })
    // Case-sensitive filesystems never surface the variant as the local override at all.
    if (result.source === 'local') {
      expect(result.localUntracked).toBeUndefined()
    }
  })

  it('does not auto-trust an issue-command inside a nested repository at .knotport', async () => {
    const repoDir = makeGitRepo()
    mkdirSync(join(repoDir, '.knotport'), { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: join(repoDir, '.knotport') })
    writeFileSync(join(repoDir, '.knotport', 'issue-command'), 'echo nested\n', 'utf8')

    const result = await readIssueCommandUnlessWslStopped(repoDir, { wakeWslDistro: true })
    expect(result.localContent).toBe('echo nested')
    expect(result.localUntracked).toBeUndefined()
  })
})
