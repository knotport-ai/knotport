import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  ordinaryOwnerLaunch,
  ordinaryOwnerToolMode,
  recordOrdinaryOwnerSend,
  reserveOrdinaryOwnerLaunch
} from './ordinary-owner-execution'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'

const desktop = vi.hoisted(() => ({ version: '0.1.0-preview.6', resources: '' }))
vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({
    getVersion: () => desktop.version,
    getAppPath: () => desktop.resources
  })
}))
vi.mock('../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => desktop.resources,
  isPackagedDesktop: () => true
}))
vi.mock('../startup/profile-startup/packaged-preview-identity', () => ({
  readPackagedPreviewMetadata: () => ({
    macFixedAcceptance: 'preview'
  })
}))

it('launches verified native Ask and Full without bundled Guard and resolves ordinary gh from PATH', async () => {
  const home = (desktop.resources = await mkdtemp(join(tmpdir(), 'native-owner-launch-')))
  const installed = join(home, 'installed')
  const inheritedShim = join(home, 'old-shims')
  try {
    await mkdir(installed)
    await mkdir(inheritedShim)
    await writeFile(join(installed, 'gh'), '#!/bin/sh\nprintf "%s\n" "$@"\n', { mode: 0o700 })
    await writeFile(join(inheritedShim, 'gh'), '#!/bin/sh\nexit 42\n', { mode: 0o700 })
    await writeFile(join(installed, 'knotport'), '#!/bin/sh\nprintf "%s\n" "$@"\n', { mode: 0o700 })
    for (const mode of ['ask', 'full-access'] as const) {
      const sessionId = `native-fixture-${mode}`
      const messageId = 'submitted-input'
      expect(ordinaryOwnerToolMode('codex', mode, mode)).toBe(true)
      recordOrdinaryOwnerSend(sessionId, messageId, () => true)
      reserveOrdinaryOwnerLaunch(sessionId, messageId, 'spawn', 1, true)
      const input = {
        sessionId,
        ordinaryOwnerLaunch: ordinaryOwnerLaunch(sessionId, 'spawn'),
        actsFor: 'owner' as const,
        platform: 'darwin' as const,
        command: 'codex',
        args: [],
        cwd: home,
        homeDir: home,
        env: {
          HOME: home,
          PATH: [inheritedShim, installed].join(delimiter),
          KNOTPORT_RUNTIME_SHIM_DIR: inheritedShim,
          KNOTPORT_GUARD_BIN: '/fixture/forbidden'
        }
      }
      const wrapped = wrapAgentSpawnWithWorkspaceSandbox(input)
      expect(wrapped.command).toBe('codex')
      expect(wrapped.sandboxed).toBe(false)
      expect(wrapped.nativeOwnerExecution).toBe(true)
      expect(wrapped.shimsEnabled).toBe(false)
      expect(wrapped.shimDir).toBeNull()
      expect(wrapped.env.KNOTPORT_GUARD_BIN).toBeUndefined()
      expect(wrapped.env.PATH).not.toContain(inheritedShim)
      const appCli = spawnSync('/bin/sh', ['-c', 'command -v knotport'], {
        cwd: home,
        env: wrapped.env,
        encoding: 'utf8'
      })
      expect(appCli.stdout.trim()).toBe(join(installed, 'knotport'))
      for (const flag of ['-R', '--repo']) {
        const argv = ['pr', 'list', flag, 'fixture/repo', '--state', 'all', '--limit', '3']
        const gh = spawnSync('/bin/sh', ['-c', 'exec gh "$@"', 'fixture', ...argv], {
          cwd: home,
          env: wrapped.env,
          encoding: 'utf8'
        })
        expect(gh.status).toBe(0)
        expect(gh.stdout.trimEnd().split('\n')).toEqual(argv)
      }
      expect(() =>
        wrapAgentSpawnWithWorkspaceSandbox({
          ...input,
          ordinaryOwnerLaunch: undefined,
          actsFor: 'owner'
        })
      ).toThrow()
    }
    expect(ordinaryOwnerToolMode('codex', 'ask', 'full-access')).toBe(false)
    expect(ordinaryOwnerToolMode('pi', 'ask', 'own')).toBe(false)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
