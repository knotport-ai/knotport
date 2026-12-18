import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cacheCloneCommand, cloneWorktreeCache } from './worktree-cache-clone'
import { seedWorktreeCaches } from './seed-worktree-caches'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import type { Repo } from '../../../../shared/repository/repo-types'

vi.mock('../../command-runner/git-exec-file', { spy: true })
let root: string
let source: string
let checkout: string
let repo: Repo
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cache-clone-test-'))
  source = join(root, 'source')
  checkout = join(root, 'checkout')
  await mkdir(join(source, 'native', 'target'), { recursive: true })
  await writeFile(join(source, 'native', 'target', 'data'), 'original')
  await mkdir(join(checkout, 'native'), { recursive: true })
  repo = {
    id: 'repo',
    kind: 'git',
    displayName: 'Project',
    path: source,
    addedAt: 1,
    badgeColor: '#000'
  }
})
afterEach(async () => {
  vi.clearAllMocks()
  await rm(root, { recursive: true, force: true })
})

it('requests GNU reflinks and skips unsupported platforms', () => {
  expect(cacheCloneCommand('linux')).toContain('--reflink=auto')
  expect(cacheCloneCommand('win32')).toBeUndefined()
})

it('skips untrusted and remote worktrees without reading repository configuration', async () => {
  await seedWorktreeCaches(repo, checkout)
  await seedWorktreeCaches(
    { ...repo, agentWorkspaceTrust: 'pre-trust', connectionId: 'remote' },
    checkout
  )
  expect(gitExecFileAsync).not.toHaveBeenCalled()
})

it.runIf(process.platform === 'darwin')(
  'seeds an opted-in APFS build cache without sharing writes',
  async () => {
    await gitExecFileAsync(['init', '-q'], { cwd: source })
    await gitExecFileAsync(['init', '-q'], { cwd: checkout })
    await gitExecFileAsync(['config', '--local', 'knotport.worktreeCachePath', 'native/target'], {
      cwd: source
    })
    await writeFile(join(checkout, '.gitignore'), '!native/target/\n')
    await seedWorktreeCaches({ ...repo, agentWorkspaceTrust: 'pre-trust' }, checkout)
    await expect(readFile(join(checkout, 'native', 'target', 'data'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    await writeFile(join(checkout, '.gitignore'), 'native/target/\n')
    await seedWorktreeCaches({ ...repo, agentWorkspaceTrust: 'pre-trust' }, checkout)
    const file = join(checkout, 'native', 'target', 'data')
    expect(await readFile(file, 'utf8')).toBe('original')
    await writeFile(file, 'edited')
    expect(await readFile(join(source, 'native', 'target', 'data'), 'utf8')).toBe('original')
    expect(await cloneWorktreeCache(source, checkout, 'native/target')).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('edited')
  }
)

it.skipIf(process.platform === 'win32')(
  'rejects traversal, links and an interrupted seed',
  async () => {
    await symlink(source, join(checkout, 'linked'))
    await symlink(source, join(source, 'native', 'target', 'link'))
    for (const path of ['../target', '/target', '.git/target', 'linked/target', 'native/target']) {
      expect(await cloneWorktreeCache(source, checkout, path)).toBe(false)
    }
    expect(await cloneWorktreeCache(source, checkout, 'native/target', AbortSignal.abort())).toBe(
      false
    )
    await expect(readFile(join(checkout, 'native', 'target', 'data'))).rejects.toMatchObject({
      code: 'ENOENT'
    })
  }
)
