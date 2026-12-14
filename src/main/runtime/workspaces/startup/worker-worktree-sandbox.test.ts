import { describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import { buildWorktreeStartupForAgent } from './runtime-worktree-agent-startup'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyFinalizedWorkerCheckout } from './worker-finalized-checkout'

const { wrap } = vi.hoisted(() => ({
  wrap: vi.fn((startup: { command: string; env?: Record<string, string> }) => ({
    ...startup,
    command: `guarded ${startup.command}`
  }))
}))

vi.mock('../../../security/universal-agent-sandbox', () => ({
  withOrchestrationWorkerTerminalSandbox: wrap
}))

describe('worker-created workspace startup', () => {
  it('uses the materialized checkout for the worker guard', async () => {
    const startup = await buildWorktreeStartupForAgent({
      repo: { path: '/repo', connectionId: null },
      agent: 'aider',
      launchSource: 'orchestration',
      bindWorkerSandboxAfterCreate: true,
      settings: getDefaultSettings('/home'),
      getLaunchRuntime: () => ({
        platform: 'darwin',
        shell: 'posix',
        launchRuntime: {
          platform: 'darwin',
          pty: { shellOverride: undefined, terminalWindowsWslDistro: null }
        }
      }),
      toSessionOptions: () => undefined
    })
    expect(wrap).not.toHaveBeenCalled()
    const bind = startup.bindWorkerStartupToWorktree
    expect(bind).toBeDefined()
    const finished = await bind?.(
      { ...startup.startup, env: { FIXTURE: 'known launch input' } },
      '/managed/new-worker'
    )
    expect(wrap).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        env: { FIXTURE: 'known launch input' },
        launchSource: 'orchestration'
      }),
      '/managed/new-worker',
      'darwin',
      false,
      expect.objectContaining({ id: 'aider' }),
      undefined,
      'full-access'
    )
    expect(finished?.command).toBe(`guarded ${startup.startup.command}`)
  })

  it('refuses a missing checkout, a different record, and a sibling Git admin pointer', async () => {
    const root = await mkdtemp(join(tmpdir(), 'worker-checkout-'))
    try {
      const repo = join(root, 'primary')
      const target = join(root, 'worker')
      const sibling = join(root, 'sibling')
      const admin = join(repo, '.git', 'worktrees', 'worker')
      const siblingAdmin = join(repo, '.git', 'worktrees', 'sibling')
      await Promise.all(
        [admin, siblingAdmin, target, sibling].map((dir) => mkdir(dir, { recursive: true }))
      )
      await writeFile(join(admin, 'gitdir'), join(target, '.git'))
      await writeFile(join(siblingAdmin, 'gitdir'), join(sibling, '.git'))
      await writeFile(join(target, '.git'), `gitdir: ${admin}\n`)
      await writeFile(join(sibling, '.git'), `gitdir: ${siblingAdmin}\n`)
      await expect(verifyFinalizedWorkerCheckout(repo, target, target)).resolves.toBe(
        await realpath(target)
      )
      await expect(
        verifyFinalizedWorkerCheckout(repo, join(root, 'gone'), join(root, 'gone'))
      ).rejects.toThrow(/missing/)
      await expect(verifyFinalizedWorkerCheckout(repo, target, sibling)).rejects.toThrow(/matches/)
      await writeFile(join(target, '.git'), `gitdir: ${siblingAdmin}\n`)
      await expect(verifyFinalizedWorkerCheckout(repo, target, target)).rejects.toThrow(/matches/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
