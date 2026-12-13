// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import SetupGuideModal from './SetupGuideModal'

function stubQuickTipsApis(): () => void {
  const originalApi = window.api
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      ...originalApi,
      skills: {
        ...originalApi?.skills,
        discover: vi.fn(async () => ({ skills: [], sources: [], scannedAt: 0 })),
        planBundled: vi.fn(async () => ({ items: [] }))
      },
      profileCard: {
        ...originalApi?.profileCard,
        getLocalProfileCard: vi.fn(async () => null)
      },
      notifications: {
        ...originalApi?.notifications,
        getPermissionStatus: vi.fn(async () => ({ supported: false, state: 'granted' })),
        playSound: vi.fn(async () => ({ played: true }))
      },
      appIcon: {
        ...originalApi?.appIcon,
        readCustomPreview: vi.fn(async () => null)
      },
      preflight: {
        ...originalApi?.preflight,
        refreshAgents: vi.fn(async () => ({
          detectedAgentIds: ['claude', 'codex'],
          agentInstallStatus: {}
        })),
        check: vi.fn(async () => ({
          gh: { installed: false, authenticated: false },
          glab: { installed: false, authenticated: false }
        }))
      },
      runtime: {
        ...originalApi?.runtime,
        call: vi.fn(async ({ method }: { method: string }) => {
          if (method === 'contextAdapters.listConnections') {
            return { ok: true, result: { connections: [] } }
          }
          if (method === 'bots.groups.list') {
            return { ok: true, result: { groups: [] } }
          }
          if (method === 'bots.list') {
            return { ok: true, result: { bots: [] } }
          }
          if (method === 'ucp.resources.list') {
            return { ok: true, result: [] }
          }
          return { ok: true, result: {} }
        })
      }
    }
  })
  return () => {
    Object.defineProperty(window, 'api', { configurable: true, value: originalApi })
  }
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('Quick tips unified modal', () => {
  it('renders Quick tips with all 7 Knotport steps across Essentials and Workflows without Orca relics', async () => {
    const restoreApi = stubQuickTipsApis()
    const updateSettings = vi.fn(async () => {})
    const openSettingsTarget = vi.fn()
    const openSettingsPage = vi.fn()
    const openArtifactsPage = vi.fn()

    try {
      act(() => {
        useAppStore.setState({
          activeModal: 'setup-guide',
          modalData: { telemetrySource: 'help_menu' },
          settings: getDefaultSettings('/tmp/quick-tips-test'),
          preflightStatusChecked: true,
          preflightStatusContextKey: 'host',
          linearStatusChecked: true,
          linearStatusContextKey: 'local#0',
          updateSettings,
          openSettingsTarget,
          openSettingsPage,
          openArtifactsPage
        })
      })

      render(
        <TooltipProvider>
          <SetupGuideModal />
        </TooltipProvider>
      )

      expect(await screen.findByText('Quick tips')).toBeTruthy()
      expect(
        screen.getByText('Step-by-step guide to getting the most out of Knotport.')
      ).toBeTruthy()

      expect(screen.getByText('Essentials')).toBeTruthy()
      expect(screen.getByText('Workflows')).toBeTruthy()

      const expectedStepTitles = [
        'Permissions & appearance',
        'Choose your default agent',
        'Build your Profile Card & add People',
        'Connect your apps & set Bot permissions',
        'Work with your Bots & Items',
        'Collaborate in Groups & delegate',
        'Publish & negotiate on Knotport Network'
      ]
      for (const title of expectedStepTitles) {
        expect(screen.getAllByText(title).length).toBeGreaterThan(0)
      }

      const legacyRelics = [
        'Getting started',
        'Milestones',
        'Terminal UI',
        'Available as terminal agents',
        'Automate workspace setup',
        'Start work in multiple repos',
        'Work on two tasks at once',
        "Use Knotport's browser"
      ]
      for (const legacy of legacyRelics) {
        expect(screen.queryByText(legacy)).toBeNull()
      }

      // Step 1: Permissions & appearance
      fireEvent.click(screen.getByRole('button', { name: /Permissions & appearance/i }))
      expect(await screen.findByText('Color mode')).toBeTruthy()
      expect(screen.getByText('App icon')).toBeTruthy()
      fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
      await waitFor(() => expect(updateSettings).toHaveBeenCalledWith({ theme: 'dark' }))

      // Step 2: Default agent (Chat-only + YOLO, no Chat UI vs Terminal UI toggle)
      fireEvent.click(screen.getByRole('button', { name: /Choose your default agent/i }))
      expect(await screen.findByText('Yolo mode')).toBeTruthy()
      expect(screen.queryByText('Available as terminal agents')).toBeNull()
      expect(screen.queryByText('Terminal UI')).toBeNull()

      // Step 3: Profile Card & People
      fireEvent.click(screen.getByRole('button', { name: /Build your Profile Card & add People/i }))
      expect(await screen.findByText('1:1 DMs with optional Private mode')).toBeTruthy()
      expect(screen.getByText('My Card')).toBeTruthy()
      fireEvent.click(screen.getByText('Open Profile Card settings'))
      expect(openSettingsTarget).toHaveBeenCalledWith({
        pane: 'knotport-account',
        repoId: null,
        sectionId: 'knotport-account-profile-card'
      })
      expect(openSettingsPage).toHaveBeenCalledTimes(1)

      // Reopen modal for remaining steps
      act(() => {
        useAppStore.getState().openModal('setup-guide', { telemetrySource: 'help_menu' })
      })

      // Step 4: Unified Context Connectors & 4-mode permission pills
      fireEvent.click(
        screen.getByRole('button', { name: /Connect your apps & set Bot permissions/i })
      )
      expect(await screen.findByText('Unified context connectors')).toBeTruthy()
      for (const modeLabel of ['Off', 'Read', 'Ask on write', 'Auto write']) {
        expect(screen.getByRole('radio', { name: modeLabel })).toBeTruthy()
      }
      fireEvent.click(screen.getByText('Open Integrations settings'))
      expect(openSettingsTarget).toHaveBeenCalledWith({ pane: 'integrations', repoId: null })

      act(() => {
        useAppStore.getState().openModal('setup-guide', { telemetrySource: 'help_menu' })
      })

      // Step 5: Bots & Items + Knotport skills
      fireEvent.click(screen.getByRole('button', { name: /Work with your Bots & Items/i }))
      expect(await screen.findByText('knotport-cli')).toBeTruthy()
      expect(screen.getByText('knotport-orchestration')).toBeTruthy()
      expect(screen.getByText('New bot')).toBeTruthy()

      // Step 6: Groups & Delegation
      fireEvent.click(screen.getByRole('button', { name: /Collaborate in Groups & delegate/i }))
      expect(await screen.findByText('Hand off to agent or Forward to…')).toBeTruthy()
      expect(screen.getByText('New Group')).toBeTruthy()

      // Step 7: Knotport Network (UCP)
      fireEvent.click(
        screen.getByRole('button', { name: /Publish & negotiate on Knotport Network/i })
      )
      expect(await screen.findByText('5-level visibility tiers')).toBeTruthy()
      expect(screen.getByText('Owner-approval checkout cards')).toBeTruthy()
      expect(screen.getByText('Publish to Knotport Network')).toBeTruthy()
      expect(document.querySelector('svg[data-knotport-network-icon]')).not.toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Open Network' }))
      expect(openArtifactsPage).toHaveBeenCalledTimes(1)
    } finally {
      restoreApi()
    }
  })

  it('tracks completion state when default agent and notifications are configured', async () => {
    const restoreApi = stubQuickTipsApis()
    try {
      const settings = {
        ...getDefaultSettings('/tmp/quick-tips-test'),
        defaultTuiAgent: 'claude' as const
      }
      act(() => {
        useAppStore.setState({
          activeModal: 'setup-guide',
          modalData: { setupStepId: 'default-agent', telemetrySource: 'sidebar' },
          settings,
          preflightStatusChecked: true,
          preflightStatusContextKey: 'host',
          linearStatusChecked: true,
          linearStatusContextKey: 'local#0'
        })
      })

      render(
        <TooltipProvider>
          <SetupGuideModal />
        </TooltipProvider>
      )

      expect(await screen.findByText('2/4')).toBeTruthy()
      expect(screen.getByText('0/3')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: /Choose your default agent/i }))
      expect(await screen.findByText('Done')).toBeTruthy()
    } finally {
      restoreApi()
    }
  })
})
