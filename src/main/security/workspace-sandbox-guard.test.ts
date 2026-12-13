import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentSessionFailureWords } from '../../shared/agent-session/failures/agent-session-failure-words'
import { providerStartupFailureFact } from '../native-chat/agent-session-wire/startup/structured-agent-session-failure-text'
import { prepareWorkspaceSandbox } from './workspace-sandbox-guard'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'

const desktop = vi.hoisted(() => ({ resources: '', packaged: true }))
vi.mock('../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => desktop.resources,
  isPackagedDesktop: () => desktop.packaged
}))

beforeEach(() => {
  desktop.resources = mkdtempSync(join(tmpdir(), 'knotport-guard-admission-'))
  desktop.packaged = true
})

afterEach(() => {
  rmSync(desktop.resources, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

const launch = { command: 'claude', args: [], platform: 'darwin' as const }

it('refuses a packaged agent launch without the bundled guard and tells the user how to repair it', async () => {
  await prepareWorkspaceSandbox('darwin')
  assert.throws(
    () => wrapAgentSpawnWithWorkspaceSandbox(launch),
    (error: unknown) => {
      const fact = providerStartupFailureFact(error)
      expect(agentSessionFailureWords(fact, { surface: 'row' }).text).toBe(
        'Knotport could not start this agent because bin/knotport-guard is missing or failed its sandbox check. The app installation appears damaged. Reinstall Knotport and try again.'
      )
      return true
    }
  )
})

it('allows the explicit development override only in an unpackaged app', () => {
  desktop.packaged = false
  const input = { ...launch, binaryPath: null }
  vi.stubEnv('KNOTPORT_DEV_ALLOW_UNSANDBOXED_AGENTS', undefined)
  vi.stubEnv('KNOTPORT_WORKSPACE_SANDBOX', undefined)
  expect(() => wrapAgentSpawnWithWorkspaceSandbox(input)).toThrow(/cargo build --locked/)

  vi.stubEnv('KNOTPORT_DEV_ALLOW_UNSANDBOXED_AGENTS', '1')
  expect(wrapAgentSpawnWithWorkspaceSandbox(input).sandboxed).toBe(false)

  desktop.packaged = true
  vi.stubEnv('KNOTPORT_WORKSPACE_SANDBOX', '0')
  expect(() => wrapAgentSpawnWithWorkspaceSandbox(input)).toThrow(/Reinstall Knotport/)
})
import assert from 'node:assert/strict'
