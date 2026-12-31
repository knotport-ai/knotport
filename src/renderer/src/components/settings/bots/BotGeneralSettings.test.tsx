// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import type { AgentPickerEntry } from '../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { Bot } from '../../../../../shared/bot-types'
import { BotAgentSettings, BotPermissionSettings } from './BotGeneralSettings'

const ENTRIES: AgentPickerEntry[] = [
  {
    agent: 'claude',
    label: 'Claude',
    rows: [{ kind: 'cli', agent: 'claude', chat: true }],
    surfaces: ['chat'],
    defaultSurface: 'chat',
    terminal: {},
    structured: { model: 'claude-sonnet-4-6' },
    catalog: {
      origin: 'probe',
      fetchedAt: 1,
      models: [
        {
          id: 'claude-sonnet-4-6',
          label: 'Sonnet 4.6',
          isDefault: true,
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' }
          ]
        }
      ]
    },
    catalogRead: 'settled'
  },
  {
    agent: 'codex',
    label: 'Codex',
    rows: [{ kind: 'cli', agent: 'codex', chat: true }],
    surfaces: ['chat'],
    defaultSurface: 'chat',
    terminal: {},
    structured: { model: 'gpt-6.2-sol' },
    catalog: {
      origin: 'probe',
      fetchedAt: 1,
      models: [
        {
          id: 'gpt-6.2-sol',
          label: 'GPT-6.2 Sol',
          isDefault: true,
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' }
          ]
        }
      ]
    },
    catalogRead: 'settled'
  }
]

vi.mock('@/components/bots/use-bot-agent-choices', () => ({
  useBotAgentMenu: () => ({
    model: {
      state: 'settled' as const,
      rows: [
        { kind: 'cli' as const, agent: 'claude' as const, chat: true },
        { kind: 'cli' as const, agent: 'codex' as const, chat: true }
      ],
      detection: {
        detectedIds: ['claude', 'codex'],
        isLoading: false,
        isRefreshing: false,
        detectionFailed: false,
        needsServerUpdate: false,
        refresh: async () => ['claude', 'codex']
      }
    },
    choices: ['claude', 'codex'] as const
  })
}))

vi.mock('@/components/agent/use-agent-launch-picker-inventory', () => ({
  useAgentLaunchPickerInventory: () => ENTRIES
}))

vi.mock('./use-bot-settings-model', () => ({
  useBotSettingsModel: () => undefined
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const BOT: Bot = stampBotHost('local', {
  id: 'bot-1',
  name: 'Atlas',
  hostId: 'local',
  folder: 'atlas',
  folderWorkspaceId: 'fw-atlas',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'session-1',
  createdAt: 1,
  updatedAt: 1
})

it('stages provider, model, and effort locally in Bot Settings and applies directly without a confirmation modal', async () => {
  const update = vi.fn(async (updates) => ({ ...BOT, ...updates }))

  render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <BotAgentSettings bot={BOT} update={update} />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )

  const trigger = screen.getByRole('button', { name: /Select agent/ })
  fireEvent.keyDown(trigger, { key: 'Enter' })

  const applyButton = await screen.findByRole('button', { name: 'Apply' })
  expect(applyButton).toHaveProperty('disabled', true)

  // Clicking Codex tab previews Codex without committing or opening a modal.
  fireEvent.click(screen.getByRole('tab', { name: 'Codex' }))
  expect(update).not.toHaveBeenCalled()
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(screen.getByRole('button', { name: 'Apply' })).toHaveProperty('disabled', false)

  // Stage High effort on Codex, then click Apply to commit directly with no modal.
  const effort = screen.getByRole('slider', { name: 'Effort' })
  for (let stop = 0; stop < 3; stop++) {
    fireEvent.keyDown(effort, { key: 'ArrowRight' })
  }
  expect(effort.getAttribute('aria-valuetext')).toBe('High')
  expect(update).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => {
    expect(update).toHaveBeenCalledWith({
      agent: 'codex',
      launch: { options: { effort: 'high' } }
    })
  })
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

it('shows the lock and key icons beside the permission choices', () => {
  render(<BotPermissionSettings bot={BOT} update={vi.fn()} />)
  for (const [name, icon] of [
    [/^Ask for approval/, 'lucide-lock'],
    [/^Approve for me/, 'lucide-key-round'],
    [/^Full access/, 'lucide-lock-open']
  ] as const) {
    const row = screen.getByRole('radio', { name })
    expect(row.querySelector('svg')?.classList.contains(icon), icon).toBe(true)
  }
})
