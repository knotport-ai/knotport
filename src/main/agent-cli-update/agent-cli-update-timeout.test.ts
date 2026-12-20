import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { findOwnAgentCli } = vi.hoisted(() => ({ findOwnAgentCli: vi.fn() }))

vi.mock('./agent-cli-own-install', () => ({ findOwnAgentCli }))
vi.mock('../native-chat/agent-model-catalog/agent-model-catalog-input-stamp', () => ({
  agentModelCatalogInputStamp: async () => 'launcher'
}))
vi.mock('../native-chat/agent-model-catalog/agent-model-catalog-store', () => ({
  agentModelCatalogStore: { expireLaunchScopes: () => {} }
}))
vi.mock('./agent-cli-latest-release', () => ({ latestAgentCliRelease: async () => '2.0.0' }))
vi.mock('./agent-cli-model-requirements', () => ({ readModelsNeedingCliUpdate: async () => [] }))
vi.mock('../agent-launch/preflight/agent-cli-version-probe', () => ({
  readAgentCliVersion: async ({ program }: { program: string }) => {
    try {
      return { version: readFileSync(join(program, '..', 'version'), 'utf8').trim() }
    } catch {
      return { version: '1.0.0' }
    }
  }
}))

import { runAgentCliUpdate } from './agent-cli-update-service'

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

let dir = ''
afterEach(() => {
  vi.useRealTimers()
  // A failed run must not leave the fake updater behind.
  try {
    readFileSync(join(dir, 'pids'), 'utf8')
      .trim()
      .split(' ')
      .forEach((pid) => alive(Number(pid)) && process.kill(Number(pid), 'SIGKILL'))
  } catch {
    // It never started.
  }
  rmSync(dir, { recursive: true, force: true })
})

/**
 * Runs the update through a fake `claude` whose update is `body`; returns the result and fake seconds
 * it took. `released` appears once `releaseAfterSeconds` fake seconds have passed.
 */
async function runFakeUpdater(
  body: string,
  { manager, releaseAfterSeconds }: { manager?: 'npm' | 'brew'; releaseAfterSeconds?: number } = {}
) {
  dir = mkdtempSync(join(tmpdir(), 'agent-cli-update-timeout-'))
  const program = join(dir, 'claude')
  writeFileSync(
    program,
    [
      '#!/bin/sh',
      // A child that keeps the updater's output open for good.
      `sleep 100000 & echo "$$ $!" > '${join(dir, 'pids')}'`,
      body
    ].join('\n')
  )
  chmodSync(program, 0o755)
  let realPath = program
  if (manager) {
    const install =
      manager === 'brew'
        ? 'Caskroom/claude-code/1.0.0'
        : 'lib/node_modules/@anthropic-ai/claude-code'
    mkdirSync(join(dir, 'bin'))
    mkdirSync(join(dir, install), { recursive: true })
    realPath = join(dir, install, 'claude')
    const executable = join(dir, 'bin', manager)
    writeFileSync(
      executable,
      `#!/bin/sh\nprintf '%s\\n' "$@" > '${join(dir, 'args')}'\necho "\${HOMEBREW_NO_SUDO:-}" > '${join(dir, 'no-sudo')}'\nexec '${program}' "$@"\n`,
      { mode: 0o755 }
    )
  }
  findOwnAgentCli.mockResolvedValue({
    program,
    realPath,
    env: { PATH: process.env.PATH ?? '' },
    command: 'claude',
    version: { prefixArgs: [], env: { PATH: process.env.PATH ?? '' } }
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let settled = false
  let seconds = 0
  const run = runAgentCliUpdate('claude', {}).finally(() => {
    settled = true
  })
  // Steps the fake clock while the real processes answer in between.
  await vi.waitFor(
    async () => {
      await vi.advanceTimersByTimeAsync(1_000)
      seconds += 1
      if (seconds === releaseAfterSeconds) {
        writeFileSync(join(dir, 'released'), '')
      }
      expect(settled).toBe(true)
    },
    { timeout: 25_000, interval: 15 }
  )
  const [updater, child] = readFileSync(join(dir, 'pids'), 'utf8').trim().split(' ').map(Number)
  return { result: await run, seconds, updater, child }
}

describe('runAgentCliUpdate', () => {
  it.skipIf(process.platform === 'win32')(
    'stops an updater that goes silent and never exits, and fails the update',
    async () => {
      const { result, seconds, updater, child } = await runFakeUpdater('wait')
      expect(result.ok).toBe(false)
      expect(result.ok ? '' : result.output).toContain('Stopped after 3 minutes without any output')
      expect(seconds).toBeLessThan(4 * 60)
      expect(alive(updater)).toBe(false)
      expect(alive(child)).toBe(false)
    },
    30_000
  )

  it.skipIf(process.platform === 'win32')(
    'settles soon after the updater exits even when a child it left holds its output',
    async () => {
      const { result, seconds, child } = await runFakeUpdater('exit 0')
      expect(seconds).toBeLessThan(30)
      expect(result.ok ? '' : result.output).toContain('left a process holding its output')
      expect(alive(child)).toBe(false)
    },
    30_000
  )

  it.skipIf(process.platform === 'win32')(
    'lets an npm install stay silent past the idle stop and finish',
    async () => {
      const { result, seconds } = await runFakeUpdater(
        [
          'kill $!',
          'while [ ! -e "${0%/*}/released" ]; do sleep 0.02; done',
          'echo "2.0.0" > "${0%/*}/version"'
        ].join('\n'),
        {
          manager: 'npm',
          releaseAfterSeconds: 4 * 60
        }
      )
      expect(result).toEqual({ ok: true })
      expect(seconds).toBeGreaterThan(4 * 60)
      expect(readFileSync(join(dir, 'args'), 'utf8').trim().split('\n')).toEqual([
        'install',
        '-g',
        '--prefix',
        dir,
        '--no-audit',
        '--no-fund',
        '@anthropic-ai/claude-code@2.0.0'
      ])
    },
    30_000
  )

  it.skipIf(process.platform === 'win32')(
    'runs the owning Homebrew cask updater without sudo',
    async () => {
      const { result } = await runFakeUpdater('kill $!; echo "2.0.0" > "${0%/*}/version"', {
        manager: 'brew'
      })
      expect(result).toEqual({ ok: true })
      expect(readFileSync(join(dir, 'args'), 'utf8')).toBe('upgrade\n--cask\nclaude-code\n')
      expect(readFileSync(join(dir, 'no-sudo'), 'utf8').trim()).toBe('1')
    },
    30_000
  )
})
