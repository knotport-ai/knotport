// @vitest-environment happy-dom
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { SettingsSetupGuidePane } from './SettingsSetupGuidePane'

vi.mock('../../setup-guide/use-setup-guide-progress', async () => {
  const { getFeatureWallSetupProgress } =
    await import('../../feature-wall/setup/feature-wall-setup-progress')
  return {
    useSetupGuideProgress: () =>
      getFeatureWallSetupProgress({
        settings: useAppStore((state) => state.settings),
        hasProfileCard: true,
        peopleContactCount: 0,
        hasConnectedConnector: true,
        hasConnectedTaskSource: false,
        botCount: 0,
        cliSkillInstalled: false,
        orchestrationSkillInstalled: false,
        groupCount: 0,
        ucpResourceCount: 0
      })
  }
})

function renderGuide() {
  const defaults = getDefaultSettings('/fixture')
  useAppStore.setState({
    settings: {
      ...defaults,
      defaultTuiAgent: 'blank',
      notifications: { ...defaults.notifications, enabled: true, agentTaskComplete: true }
    }
  })
  return {
    user: userEvent.setup(),
    ...render(
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <SettingsSetupGuidePane />
        </ConfirmationDialogProvider>
      </TooltipProvider>
    )
  }
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('starts with all seven tips collapsed and no tip actions visible', () => {
  renderGuide()
  const rows = screen.getAllByRole('button', { expanded: false })
  expect(rows).toHaveLength(7)
  for (const row of rows) {
    const panel = document.getElementById(row.getAttribute('aria-controls') ?? '')
    expect(panel?.hidden).toBe(true)
  }
  expect(screen.queryByRole('button', { name: 'New Group' })).toBeNull()
})

it('updates group counts when setup progress changes without opening a tip', () => {
  renderGuide()
  const essentials = within(screen.getByRole('region', { name: 'Essentials' }))
  const workflows = within(screen.getByRole('region', { name: 'Workflows' }))
  expect(essentials.getByText('3/4')).toBeTruthy()
  expect(workflows.getByText('0/3')).toBeTruthy()

  const settings = useAppStore.getState().settings!
  act(() => useAppStore.setState({ settings: { ...settings, defaultTuiAgent: 'claude' } }))
  expect(essentials.getByText('4/4')).toBeTruthy()
  expect(workflows.getByText('0/3')).toBeTruthy()
  expect(screen.getAllByRole('button', { expanded: false })).toHaveLength(7)
})

it('allows one expanded tip and collapses it on a second click', async () => {
  const { user } = renderGuide()
  const agents = screen.getByRole('button', { name: 'Choose your default agent' })
  const groups = screen.getByRole('button', { name: 'Collaborate in Groups & delegate' })
  await user.click(agents)
  expect(screen.getByRole('button', { name: 'Open Agents' })).toBeTruthy()
  await user.click(groups)
  expect(agents.getAttribute('aria-expanded')).toBe('false')
  expect(screen.getAllByRole('button', { expanded: true })).toEqual([groups])
  await user.click(groups)
  expect(groups.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByRole('button', { name: 'New Group' })).toBeNull()
})

it('toggles the same focused tip with Enter and Space', async () => {
  const { user } = renderGuide()
  await user.tab()
  const row = screen.getByRole('button', { name: 'Permissions & appearance' })
  expect(document.activeElement).toBe(row)
  await user.keyboard('{Enter}')
  expect(row.getAttribute('aria-expanded')).toBe('true')
  await user.keyboard(' ')
  expect(row.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(row)
})

it('opens the existing default agent settings target', async () => {
  const { user } = renderGuide()
  await user.click(screen.getByRole('button', { name: 'Choose your default agent' }))
  await user.click(screen.getByRole('button', { name: 'Open Agents' }))
  expect(useAppStore.getState().activeView).toBe('settings')
  expect(useAppStore.getState().settingsNavigationTarget).toMatchObject({
    pane: 'agents',
    sectionId: 'agents-default-agent'
  })
})

it('opens the real group creation dialog from the inline action', async () => {
  const { user } = renderGuide()
  await user.click(screen.getByRole('button', { name: 'Collaborate in Groups & delegate' }))
  await user.click(screen.getByRole('button', { name: 'New Group' }))
  await act(() => vi.dynamicImportSettled())
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByRole('button', { name: 'Create' })).toBeTruthy()
})
