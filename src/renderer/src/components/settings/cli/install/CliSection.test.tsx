// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { CliInstallStatus } from '../../../../../../shared/cli/cli-install-types'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import { CliSection } from './CliSection'

vi.mock('@/hooks/skills/discovery/useInstalledAgentSkills', () => ({
  GLOBAL_AGENT_SKILL_SOURCE_KINDS: [],
  useInstalledAgentSkill: () => ({ installed: true, loading: false, error: null, refresh: vi.fn() })
}))
vi.mock('../../../../hooks/skills/freshness/use-local-cli-skill-freshness-name', () => ({
  useLocalCliSkillFreshnessName: () => null
}))
vi.mock('../../../skills/setup/AgentSkillSetupPanel', () => ({ AgentSkillSetupPanel: () => null }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function status(state: CliInstallStatus['state']): CliInstallStatus {
  return {
    platform: 'darwin',
    commandName: 'knotport',
    commandPath: '/usr/local/bin/knotport',
    pathDirectory: '/usr/local/bin',
    pathConfigured: true,
    launcherPath: null,
    installMethod: 'symlink',
    supported: true,
    state,
    currentTarget: null,
    unsupportedReason: null,
    detail: null
  }
}

// Runs first, while this computer's registration was never read.
it('offers one way to check again when the first check fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const getInstallStatus = vi.fn(async (): Promise<CliInstallStatus> => {
    throw new Error('EIO: i/o error, read /usr/local/bin/knotport')
  })
  vi.stubGlobal('api', { cli: { getInstallStatus } })
  render(<CliSection currentPlatform="darwin" settings={getDefaultSettings('/home')} />)
  await act(async () => {})
  // Nothing is known, so the switch doesn't read as off and the header's refresh keeps its place unseen.
  const hidden = (element: HTMLElement): boolean => element.closest('.invisible') !== null
  expect(hidden(screen.getByRole('switch'))).toBe(true)
  expect(hidden(screen.getByRole('button', { name: 'Refresh CLI status' }))).toBe(true)

  getInstallStatus.mockResolvedValueOnce(status('installed'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  })
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  expect(hidden(screen.getByRole('switch'))).toBe(false)
  expect(hidden(screen.getByRole('button', { name: 'Refresh CLI status' }))).toBe(false)
})

it('keeps the command registered when a check from before it answers late', async () => {
  const getInstallStatus = vi.fn(async () => status('not_installed'))
  vi.stubGlobal('api', { cli: { getInstallStatus, install: async () => status('installed') } })
  const section = <CliSection currentPlatform="darwin" settings={getDefaultSettings('/home')} />
  const first = render(section)
  await act(async () => {})
  first.unmount()

  const late = Promise.withResolvers<CliInstallStatus>()
  getInstallStatus.mockReturnValueOnce(late.promise)
  render(section)
  fireEvent.click(screen.getByRole('switch'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Register' }))
  })
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  await act(async () => late.resolve(status('not_installed')))
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
})
