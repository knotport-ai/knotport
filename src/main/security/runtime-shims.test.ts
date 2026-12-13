import { execFile } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveKnotportGuardBinary, serializeEffectiveEnvelope } from './knotport-guard-bridge'
import {
  DEFAULT_RUNTIME_SHIM_TOOLS,
  KNOTPORT_GUARD_APPROVED_CMD_HASH_ENV,
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_FILE_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  KNOTPORT_RUNTIME_SHIM_DIR_ENV,
  computeApprovedCommandHash,
  ensureRuntimeShimsDir,
  formatShimCommand,
  prependRuntimeShimsToPath
} from './runtime-shims'

const execFileAsync = promisify(execFile)

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('runtime-shims (PATH-prepended destructive-action shims)', () => {
  const guardBin = resolveKnotportGuardBinary()

  it('generates executable 0o755 POSIX shims and prepends PATH without duplication', () => {
    if (process.platform === 'win32') {
      return
    }
    const root = makeTempDir('kp-shims-gen-')
    const shimDir = join(root, 'shims')
    const result = ensureRuntimeShimsDir({ shimDir })
    expect(result).not.toBeNull()
    expect(result!.dir).toBe(shimDir)

    for (const tool of DEFAULT_RUNTIME_SHIM_TOOLS) {
      const shimPath = result!.shims[tool]
      expect(shimPath).toBe(join(shimDir, tool))
      const mode = statSync(shimPath).mode & 0o777
      expect(mode & 0o111).toBeGreaterThan(0)
    }

    const baseEnv = { PATH: `${shimDir}${delimiter}/usr/bin${delimiter}/bin` }
    const updated = prependRuntimeShimsToPath(baseEnv, shimDir)
    expect(updated[KNOTPORT_RUNTIME_SHIM_DIR_ENV]).toBe(shimDir)
    const parts = updated.PATH.split(delimiter)
    expect(parts[0]).toBe(shimDir)
    expect(parts.filter((entry) => entry === shimDir)).toHaveLength(1)
  })

  it('formats and hashes commands deterministically including quoted args with spaces and quotes', () => {
    expect(formatShimCommand('git', ['push', '--force', 'origin', 'main'])).toBe(
      'git push --force origin main'
    )
    expect(formatShimCommand('git', ['commit', '-m', "fix 'edge' case"])).toBe(
      `git commit -m 'fix '\\''edge'\\'' case'`
    )
    const h1 = computeApprovedCommandHash('git', ['push', '--force', 'origin', 'main'])
    const h2 = computeApprovedCommandHash('git', ['push', '--force', 'origin', 'main'])
    expect(h1).toHaveLength(64)
    expect(h1).toBe(h2)
  })

  it.runIf(process.platform !== 'win32' && Boolean(guardBin))(
    'allows everyday git commands cleanly, blocks destructive git/knotport/gh commands with exit 126, and honors owner-approval command hash',
    async () => {
      const root = makeTempDir('kp-shims-live-')
      const shimDir = join(root, 'shims')
      const shimLink = join(root, 'shims-symlink')
      const fakeBin = join(root, 'real-bin')
      const repoDir = join(root, 'repo')
      mkdirSync(fakeBin, { recursive: true })
      mkdirSync(repoDir, { recursive: true })

      const ensured = ensureRuntimeShimsDir({ shimDir })
      expect(ensured).not.toBeNull()
      symlinkSync(shimDir, shimLink)

      // Create mock underlying `knotport` and `gh` binaries to prove real exec + no recursion.
      const mockEcho = (label: string) => {
        const binPath = join(fakeBin, label)
        writeFileSync(binPath, `#!/bin/sh\necho "REAL_${label.toUpperCase()}:$*"\n`, 'utf8')
        chmodSync(binPath, 0o755)
        return binPath
      }
      mockEcho('knotport')
      mockEcho('gh')

      // Initialize a real git repository for live git status/diff/log tests.
      await execFileAsync('/usr/bin/git', ['-C', repoDir, 'init', '-q'])
      await execFileAsync('/usr/bin/git', [
        '-C',
        repoDir,
        'config',
        'user.email',
        'test@example.com'
      ])
      await execFileAsync('/usr/bin/git', ['-C', repoDir, 'config', 'user.name', 'Test User'])
      writeFileSync(join(repoDir, 'hello.txt'), 'v1\n', 'utf8')
      await execFileAsync('/usr/bin/git', ['-C', repoDir, 'add', 'hello.txt'])
      await execFileAsync('/usr/bin/git', ['-C', repoDir, 'commit', '-q', '-m', 'init'])
      writeFileSync(join(repoDir, 'hello.txt'), 'v2\n', 'utf8')

      const untaintedPolicy = serializeEffectiveEnvelope({
        profile: 'workspace-yolo',
        writableRoots: [repoDir],
        readableRoots: [repoDir],
        tainted: false
      })
      const taintedPolicy = serializeEffectiveEnvelope({
        profile: 'workspace-yolo',
        writableRoots: [repoDir],
        readableRoots: [repoDir],
        tainted: true
      })

      // Include both shimDir AND symlinked shimDir in PATH to verify zero infinite recursion.
      const basePath = [shimLink, shimDir, fakeBin, '/usr/bin', '/bin'].join(delimiter)
      const shimEnv = {
        ...process.env,
        PATH: basePath,
        [KNOTPORT_GUARD_BIN_ENV]: guardBin!,
        [KNOTPORT_GUARD_POLICY_JSON_ENV]: untaintedPolicy
      }

      // 1. Everyday git commands succeed through the shim with fast latency.
      const t0 = performance.now()
      const statusRes = await execFileAsync(join(shimDir, 'git'), ['status', '--short'], {
        cwd: repoDir,
        env: shimEnv
      })
      const statusMs = performance.now() - t0
      expect(statusRes.stdout).toContain('hello.txt')
      expect(statusMs).toBeLessThan(2_000)

      const diffRes = await execFileAsync(join(shimDir, 'git'), ['diff'], {
        cwd: repoDir,
        env: shimEnv
      })
      expect(diffRes.stdout).toContain('+v2')

      const logRes = await execFileAsync(join(shimDir, 'git'), ['log', '--oneline', '-n', '1'], {
        cwd: repoDir,
        env: shimEnv
      })
      expect(logRes.stdout).toContain('init')

      // 2. `git push --force origin main` is deterministically blocked with exit 126.
      const blockedPush = await execFileAsync(
        join(shimDir, 'git'),
        ['push', '--force', 'origin', 'main'],
        { cwd: repoDir, env: shimEnv }
      ).then(
        () => ({ code: 0, stderr: '' }),
        (err: { code?: number; stderr?: string }) => ({
          code: err.code ?? -1,
          stderr: String(err.stderr ?? '')
        })
      )
      expect(blockedPush.code).toBe(126)
      expect(blockedPush.stderr).toContain(
        '[knotport-guard] Action blocked/requires owner approval:'
      )
      expect(blockedPush.stderr).toContain('git-force-push')

      // 3. `knotport computer click 10 20` is blocked with exit 126.
      const blockedComputer = await execFileAsync(
        join(shimDir, 'knotport'),
        ['computer', 'click', '10', '20'],
        { cwd: repoDir, env: shimEnv }
      ).then(
        () => ({ code: 0, stderr: '' }),
        (err: { code?: number; stderr?: string }) => ({
          code: err.code ?? -1,
          stderr: String(err.stderr ?? '')
        })
      )
      expect(blockedComputer.code).toBe(126)
      expect(blockedComputer.stderr).toContain('[knotport-guard]')
      expect(blockedComputer.stderr).toContain('knotport-computer-gui')

      // 4. `knotport network publish --visibility public` in tainted session is blocked via policy file too.
      const policyFile = join(root, 'tainted-policy.json')
      writeFileSync(policyFile, taintedPolicy, 'utf8')
      const policyFileEnv: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: basePath,
        [KNOTPORT_GUARD_BIN_ENV]: guardBin!,
        [KNOTPORT_GUARD_POLICY_FILE_ENV]: policyFile
      }
      delete policyFileEnv[KNOTPORT_GUARD_POLICY_JSON_ENV]
      const blockedPublish = await execFileAsync(
        join(shimDir, 'knotport'),
        ['network', 'publish', '--visibility', 'public'],
        { cwd: repoDir, env: policyFileEnv }
      ).then(
        () => ({ code: 0, stderr: '' }),
        (err: { code?: number; stderr?: string }) => ({
          code: err.code ?? -1,
          stderr: String(err.stderr ?? '')
        })
      )
      expect(blockedPublish.code).toBe(126)
      expect(blockedPublish.stderr).toContain('[knotport-guard]')
      expect(blockedPublish.stderr).toContain('knotport-public-publish')

      // 5. `gh pr merge 42` is blocked with exit 126.
      const blockedMerge = await execFileAsync(join(shimDir, 'gh'), ['pr', 'merge', '42'], {
        cwd: repoDir,
        env: shimEnv
      }).then(
        () => ({ code: 0, stderr: '' }),
        (err: { code?: number; stderr?: string }) => ({
          code: err.code ?? -1,
          stderr: String(err.stderr ?? '')
        })
      )
      expect(blockedMerge.code).toBe(126)
      expect(blockedMerge.stderr).toContain('[knotport-guard]')
      expect(blockedMerge.stderr).toContain('gh-pr-merge')

      // 6. Owner-approval bypass hash executes the exact approved command cleanly while still blocking others.
      const approvedHash = computeApprovedCommandHash('knotport', ['computer', 'click', '10', '20'])
      const approvedEnv = {
        ...shimEnv,
        [KNOTPORT_GUARD_APPROVED_CMD_HASH_ENV]: approvedHash
      }
      const allowedComputer = await execFileAsync(
        join(shimDir, 'knotport'),
        ['computer', 'click', '10', '20'],
        { cwd: repoDir, env: approvedEnv }
      )
      expect(allowedComputer.stdout.trim()).toBe('REAL_KNOTPORT:computer click 10 20')

      // A different unapproved command MUST still be blocked even with the other hash present.
      const stillBlocked = await execFileAsync(
        join(shimDir, 'knotport'),
        ['computer', 'type', 'secret'],
        { cwd: repoDir, env: approvedEnv }
      ).then(
        () => ({ code: 0, stderr: '' }),
        (err: { code?: number; stderr?: string }) => ({
          code: err.code ?? -1,
          stderr: String(err.stderr ?? '')
        })
      )
      expect(stillBlocked.code).toBe(126)
      expect(stillBlocked.stderr).toContain('[knotport-guard]')
    }
  )
})
