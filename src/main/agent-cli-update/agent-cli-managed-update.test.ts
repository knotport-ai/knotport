import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { managedAgentCliUpdatePlan, managedReleaseSource } from './agent-cli-managed-update'

let prefix: string | undefined
afterEach(async () => {
  if (prefix) {
    await rm(prefix, { recursive: true, force: true })
    prefix = undefined
  }
})

describe('managed CLI update plans', () => {
  it.skipIf(process.platform === 'win32').each(['claude-code', 'claude-code@latest'])(
    'targets the installed %s cask in its own prefix',
    async (keg) => {
      prefix = await mkdtemp(join(tmpdir(), 'cli update brew '))
      const installed = join(prefix, 'Caskroom', keg, '2.1.345')
      const brew = join(prefix, 'bin', 'brew')
      await mkdir(installed, { recursive: true })
      await mkdir(join(prefix, 'bin'))
      const realPath = join(installed, 'claude')
      const source = managedReleaseSource('claude', '2.1.345', realPath)
      expect(source).toEqual({ kind: 'homebrew', keg, cask: true })
      expect(await managedAgentCliUpdatePlan('claude', realPath, source, '2.1.352')).toEqual({
        runnable: false,
        command: `brew upgrade --cask ${keg}`
      })
      await writeFile(brew, '#!/bin/sh\n', { mode: 0o755 })
      expect(await managedAgentCliUpdatePlan('claude', realPath, source, '2.1.352')).toMatchObject({
        runnable: true,
        args: ['upgrade', '--cask', keg],
        manager: { program: brew, env: { NONINTERACTIVE: '1', HOMEBREW_NO_SUDO: '1' } }
      })
    }
  )

  it('skips unrelated kegs and project-local npm packages', () => {
    expect(managedReleaseSource('claude', '2.1.345', '/prefix/Cellar/mise/1/bin/claude')).toBeNull()
    expect(
      managedReleaseSource('codex', '0.140.0', '/project/node_modules/@openai/codex/bin/codex')
    ).toBeNull()
  })

  it('keeps an app cask manual even though it owns the detected CLI', async () => {
    const realPath = '/prefix/Caskroom/deepseek-harness/1.2.0/dsh'
    const source = managedReleaseSource('dsh', '1.2.0', realPath)
    expect(await managedAgentCliUpdatePlan('dsh', realPath, source, '1.3.0')).toEqual({
      runnable: false,
      command: 'brew upgrade --cask deepseek-harness'
    })
  })
})
