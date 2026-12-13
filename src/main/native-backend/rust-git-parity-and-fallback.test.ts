import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { GitStatusEntry, GitStatusResult } from '../../shared/git/status/git-status-types'
import { clearGitStatusLineStatsCacheKey } from '../../shared/git/status/git-status-line-stats-cache'
import { installRealWorkerThreadChildProcesses } from '../worker-thread-child-process/worker-thread-child-process-real.test-fixtures'
import { getStatus } from '../git/source-control/status/status-read'
import { getStatusLineStatsCacheKey } from '../git/source-control/status/status-branch-line-total-input'
import {
  countCompareDivergence,
  resolveCompareRef
} from '../git/source-control/comparisons/compare-ref-oids'
import { readGitBlobAtOidPath } from '../git/source-control/diffs/git-blob-read'
import { stageFile } from '../git/source-control/mutations/staging'
import { isRustGitEnabled, RUST_DAEMON_BIN_ENV_VAR, RUST_GIT_ENV_VAR } from './rust-backend-flags'
import { resolveRustDaemonBinaryPath } from './rust-daemon-binary'
import {
  isRustDaemonRunning,
  resetRustDaemonClientForTests,
  shutdownRustDaemonClient
} from './rust-daemon-client'
import { requestRustDaemonHealth, requestRustGitStatus } from './rust-daemon-rpc'
import {
  isRustGitEligible,
  tryReadRustGitAheadBehind,
  tryReadRustGitBlob,
  tryReadRustGitHead,
  tryReadRustGitRefs,
  tryReadRustGitStatus
} from './rust-git-bridge'

installRealWorkerThreadChildProcesses()

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Knotport Parity',
      GIT_AUTHOR_EMAIL: 'parity@knotport.local',
      GIT_COMMITTER_NAME: 'Knotport Parity',
      GIT_COMMITTER_EMAIL: 'parity@knotport.local'
    }
  }).trim()
}

function createRepoWithOrigin(root: string): { origin: string; mainRepo: string } {
  const origin = path.join(root, 'origin.git')
  const mainRepo = path.join(root, 'main-repo')
  mkdirSync(origin, { recursive: true })
  mkdirSync(mainRepo, { recursive: true })

  runGit(origin, ['init', '--bare', '-b', 'main'])
  runGit(mainRepo, ['init', '-b', 'main'])
  runGit(mainRepo, ['config', 'user.name', 'Knotport Parity'])
  runGit(mainRepo, ['config', 'user.email', 'parity@knotport.local'])
  runGit(mainRepo, ['config', 'commit.gpgSign', 'false'])
  runGit(mainRepo, ['config', 'core.hooksPath', '.git/no-hooks'])
  runGit(mainRepo, ['remote', 'add', 'origin', origin])

  mkdirSync(path.join(mainRepo, 'src'), { recursive: true })
  writeFileSync(path.join(mainRepo, 'src', 'alpha.txt'), 'line1\nline2\nline3\nline4\n')
  writeFileSync(path.join(mainRepo, 'src', 'beta.txt'), 'hello\nworld\nfoo\nbar\nbaz\n')
  writeFileSync(
    path.join(mainRepo, 'src', 'to_rename.txt'),
    'unique content line 1\nunique content line 2\nunique content line 3\nunique content line 4\n'
  )
  writeFileSync(path.join(mainRepo, 'src', 'to_delete_staged.txt'), 'gone1\ngone2\n')
  writeFileSync(path.join(mainRepo, 'src', 'to_delete_unstaged.txt'), 'drop1\ndrop2\ndrop3\n')
  writeFileSync(path.join(mainRepo, 'src', 'bin.dat'), Buffer.from([0, 1, 2, 3, 4]))
  writeFileSync(path.join(mainRepo, '.gitignore'), '*.ignored\n')

  runGit(mainRepo, ['add', '.'])
  runGit(mainRepo, ['commit', '-m', 'initial commit'])
  runGit(mainRepo, ['push', '-u', 'origin', 'main'])
  return { origin, mainRepo }
}

function applyDirtyChanges(repoPath: string): void {
  writeFileSync(
    path.join(repoPath, 'src', 'alpha.txt'),
    'line1\nline2-staged\nline3\nline4\nline5-staged\n'
  )
  runGit(repoPath, ['add', 'src/alpha.txt'])
  writeFileSync(
    path.join(repoPath, 'src', 'alpha.txt'),
    'line1\nline2-staged\nline3\nline4\nline5-staged\nline6-unstaged\n'
  )
  writeFileSync(path.join(repoPath, 'src', 'beta.txt'), 'hello\nWORLD\nfoo\nbaz\n')
  writeFileSync(path.join(repoPath, 'src', 'added.txt'), 'new1\nnew2\nnew3')
  runGit(repoPath, ['add', 'src/added.txt'])
  runGit(repoPath, ['mv', 'src/to_rename.txt', 'src/renamed.txt'])
  runGit(repoPath, ['rm', 'src/to_delete_staged.txt'])
  rmSync(path.join(repoPath, 'src', 'to_delete_unstaged.txt'))
  writeFileSync(path.join(repoPath, 'src', 'bin.dat'), Buffer.from([0, 1, 2, 3, 9, 8]))

  mkdirSync(path.join(repoPath, 'untracked_dir', 'nested'), { recursive: true })
  writeFileSync(path.join(repoPath, 'untracked_dir', 'nested', 'note.txt'), 'u1\nu2\nu3\n')
  writeFileSync(path.join(repoPath, 'empty.txt'), '')
  writeFileSync(path.join(repoPath, 'untracked.bin'), Buffer.from([0, 255, 254]))
  writeFileSync(path.join(repoPath, 'skip.ignored'), 'must not appear\n')
}

function normalizeStatusForParity(result: GitStatusResult): {
  head?: string
  branch?: string
  conflictOperation: GitStatusResult['conflictOperation']
  upstreamStatus?: GitStatusResult['upstreamStatus']
  entries: GitStatusEntry[]
} {
  const entries = [...result.entries].sort((a, b) => {
    const keyA = `${a.path}\0${a.area}\0${a.status}\0${a.oldPath ?? ''}`
    const keyB = `${b.path}\0${b.area}\0${b.status}\0${b.oldPath ?? ''}`
    return keyA.localeCompare(keyB)
  })
  return {
    head: result.head,
    branch: result.branch,
    conflictOperation: result.conflictOperation,
    upstreamStatus: result.upstreamStatus,
    entries
  }
}

describe('knotport-git Electron integration parity and fallback', () => {
  const tempDirs: string[] = []
  const savedGitFlag = process.env[RUST_GIT_ENV_VAR]
  const savedDaemonBin = process.env[RUST_DAEMON_BIN_ENV_VAR]

  function restoreEnv(): void {
    if (savedGitFlag === undefined) {
      delete process.env[RUST_GIT_ENV_VAR]
    } else {
      process.env[RUST_GIT_ENV_VAR] = savedGitFlag
    }
    if (savedDaemonBin === undefined) {
      delete process.env[RUST_DAEMON_BIN_ENV_VAR]
    } else {
      process.env[RUST_DAEMON_BIN_ENV_VAR] = savedDaemonBin
    }
  }

  afterEach(async () => {
    restoreEnv()
    await resetRustDaemonClientForTests()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  afterAll(async () => {
    restoreEnv()
    await shutdownRustDaemonClient()
  })

  it('locates knotportd-rs binary and reports daemon health cleanly', async () => {
    const binPath = await resolveRustDaemonBinaryPath()
    expect(binPath).not.toBeNull()
    const health = await requestRustDaemonHealth()
    expect(health).not.toBeNull()
    expect(health?.service).toBe('knotportd-rs')
    expect(isRustDaemonRunning()).toBe(true)

    await shutdownRustDaemonClient()
    expect(isRustDaemonRunning()).toBe(false)
  })

  it('parses KNOTPORT_RUST_GIT feature flag values consistently', () => {
    expect(isRustGitEnabled({})).toBe(true)
    expect(isRustGitEnabled({ [RUST_GIT_ENV_VAR]: '1' })).toBe(true)
    expect(isRustGitEnabled({ [RUST_GIT_ENV_VAR]: 'true' })).toBe(true)
    expect(isRustGitEnabled({ [RUST_GIT_ENV_VAR]: '0' })).toBe(false)
    expect(isRustGitEnabled({ [RUST_GIT_ENV_VAR]: 'false' })).toBe(false)
    expect(isRustGitEnabled({ [RUST_GIT_ENV_VAR]: 'OFF' })).toBe(false)
  })

  it('matches KNOTPORT_RUST_GIT=1 vs KNOTPORT_RUST_GIT=0 field-by-field on main repo and linked worktree', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'knotport-rust-git-parity-'))
    tempDirs.push(root)
    const { mainRepo } = createRepoWithOrigin(root)

    // Create a linked worktree before dirtying mainRepo.
    const linkedWorktree = path.join(root, 'linked-wt')
    runGit(mainRepo, ['worktree', 'add', '-b', 'feature/parity', linkedWorktree, 'HEAD'])

    // Add one ahead commit on mainRepo so ahead/behind and rev-list diverge from origin/main.
    writeFileSync(path.join(mainRepo, 'src', 'ahead.txt'), 'ahead1\nahead2\n')
    runGit(mainRepo, ['add', 'src/ahead.txt'])
    runGit(mainRepo, ['commit', '-m', 'ahead commit'])
    const baseOid = runGit(mainRepo, ['rev-parse', 'origin/main'])
    const headOid = runGit(mainRepo, ['rev-parse', 'HEAD'])

    applyDirtyChanges(mainRepo)
    applyDirtyChanges(linkedWorktree)

    for (const targetRepo of [mainRepo, linkedWorktree]) {
      process.env[RUST_GIT_ENV_VAR] = '1'
      clearGitStatusLineStatsCacheKey(getStatusLineStatsCacheKey(targetRepo, {}))
      expect(isRustGitEligible(targetRepo, {})).toBe(true)
      const rawSnap = await requestRustGitStatus({ path: targetRepo, includeLineStats: true })
      expect(rawSnap?.engine).toEqual({ kind: 'gix' })
      const rustDirect = await tryReadRustGitStatus(targetRepo, {}, 0)
      expect(rustDirect).not.toBeNull()
      const statusRust = await getStatus(targetRepo)

      process.env[RUST_GIT_ENV_VAR] = '0'
      clearGitStatusLineStatsCacheKey(getStatusLineStatsCacheKey(targetRepo, {}))
      expect(await tryReadRustGitStatus(targetRepo, {}, 0)).toBeNull()
      const statusCli = await getStatus(targetRepo)

      expect(normalizeStatusForParity(statusRust)).toEqual(normalizeStatusForParity(statusCli))
    }

    // Verify HEAD/branch, refs, rev-list ahead/behind, and cat-file blob parity.
    process.env[RUST_GIT_ENV_VAR] = '1'
    const rustHead = await tryReadRustGitHead(mainRepo)
    expect(rustHead).not.toBeNull()
    expect(rustHead?.branch).toBe('main')
    expect(rustHead?.headOid).toBe(headOid)

    const rustRefs = await tryReadRustGitRefs(mainRepo, 'refs/heads/')
    expect(rustRefs?.map((r) => r.shortName)).toEqual(['feature/parity', 'main'])

    const compareRefRust = await resolveCompareRef(mainRepo)
    const divergenceRust = await countCompareDivergence(mainRepo, baseOid, headOid)
    const blobTextRust = await readGitBlobAtOidPath(mainRepo, headOid, 'src/alpha.txt')
    const blobBinRust = await readGitBlobAtOidPath(mainRepo, headOid, 'src/bin.dat')
    expect(await tryReadRustGitAheadBehind(mainRepo, headOid, baseOid)).toEqual({
      ahead: 1,
      behind: 0
    })
    const directBlob = await tryReadRustGitBlob(mainRepo, `${headOid}^{tree}:src/alpha.txt`, 1024)
    expect(directBlob.kind).toBe('blob')

    process.env[RUST_GIT_ENV_VAR] = '0'
    const compareRefCli = await resolveCompareRef(mainRepo)
    const divergenceCli = await countCompareDivergence(mainRepo, baseOid, headOid)
    const blobTextCli = await readGitBlobAtOidPath(mainRepo, headOid, 'src/alpha.txt')
    const blobBinCli = await readGitBlobAtOidPath(mainRepo, headOid, 'src/bin.dat')

    expect(compareRefRust).toBe(compareRefCli)
    expect(divergenceRust).toEqual(divergenceCli)
    expect(divergenceRust).toEqual({ ahead: 1, behind: 0 })
    expect(blobTextRust).toEqual(blobTextCli)
    expect(blobBinRust).toEqual(blobBinCli)
  })

  it('automatically falls back to git CLI on missing binary, submodules, sparse-checkout, textconv, WSL, and writes', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'knotport-rust-git-fallback-'))
    tempDirs.push(root)
    const { mainRepo } = createRepoWithOrigin(root)
    writeFileSync(path.join(mainRepo, 'src', 'beta.txt'), 'changed\n')

    // 1. Missing binary fallback (KNOTPORT_RUST_GIT=1 still works via git CLI).
    process.env[RUST_GIT_ENV_VAR] = '1'
    process.env[RUST_DAEMON_BIN_ENV_VAR] = path.join(root, 'missing-knotportd-rs')
    await resetRustDaemonClientForTests()
    expect(await resolveRustDaemonBinaryPath()).toBeNull()
    expect(await tryReadRustGitStatus(mainRepo, {}, 0)).toBeNull()
    const statusWithoutBinary = await getStatus(mainRepo)
    expect(statusWithoutBinary.branch).toBe('refs/heads/main')
    expect(statusWithoutBinary.entries.some((e) => e.path === 'src/beta.txt')).toBe(true)

    // Write operations always use git CLI and succeed even without the Rust binary.
    await stageFile(mainRepo, 'src/beta.txt')
    const afterStage = await getStatus(mainRepo)
    expect(afterStage.entries).toContainEqual(
      expect.objectContaining({ path: 'src/beta.txt', area: 'staged', status: 'modified' })
    )

    // Restore valid binary for repository-feature fallback checks.
    restoreEnv()
    process.env[RUST_GIT_ENV_VAR] = '1'
    await resetRustDaemonClientForTests()

    // 2. WSL path guard falls back immediately before IPC.
    expect(isRustGitEligible(mainRepo, { wslDistro: 'Ubuntu' })).toBe(false)
    expect(isRustGitEligible('\\\\wsl$\\Ubuntu\\home\\dev\\repo')).toBe(false)
    expect(await tryReadRustGitStatus(mainRepo, { wslDistro: 'Ubuntu' }, 0)).toBeNull()

    // 3. Submodules (.gitmodules) fall back to Electron's git CLI path.
    const submoduleRepo = path.join(root, 'sub-repo')
    mkdirSync(submoduleRepo, { recursive: true })
    runGit(submoduleRepo, ['init', '-b', 'main'])
    writeFileSync(path.join(submoduleRepo, '.gitmodules'), '[submodule "lib"]\n\tpath = lib\n')
    expect(await tryReadRustGitStatus(submoduleRepo, {}, 0)).toBeNull()
    const subStatus = await getStatus(submoduleRepo)
    expect(subStatus.entries.some((e) => e.path === '.gitmodules')).toBe(true)

    // 4. Sparse-checkout falls back to git CLI.
    const sparseRepo = path.join(root, 'sparse-repo')
    mkdirSync(sparseRepo, { recursive: true })
    runGit(sparseRepo, ['init', '-b', 'main'])
    runGit(sparseRepo, ['config', 'core.sparseCheckout', 'true'])
    writeFileSync(path.join(sparseRepo, 'file.txt'), 'sparse\n')
    expect(await tryReadRustGitStatus(sparseRepo, {}, 0)).toBeNull()
    const sparseStatus = await getStatus(sparseRepo)
    expect(sparseStatus.entries.some((e) => e.path === 'file.txt')).toBe(true)

    // 5. Textconv / diff filter in .gitattributes falls back to git CLI.
    const textconvRepo = path.join(root, 'textconv-repo')
    mkdirSync(textconvRepo, { recursive: true })
    runGit(textconvRepo, ['init', '-b', 'main'])
    writeFileSync(path.join(textconvRepo, '.gitattributes'), '*.bin diff=hexdump\n')
    expect(await tryReadRustGitStatus(textconvRepo, {}, 0)).toBeNull()
    const textconvStatus = await getStatus(textconvRepo)
    expect(textconvStatus.entries.some((e) => e.path === '.gitattributes')).toBe(true)
  })
})
