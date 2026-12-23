// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentPermissionChoiceName } from '@/components/agent/launch-settings/AgentPermissionChoiceItems'
import { ChatSurfacePreview } from '@/components/agent/launch-settings/AgentDefaultSurfacePreviews'
import { FeatureTipChatComposer } from '@/components/feature-tips/FeatureTipChatCard'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  AGENT_CHAT_PERMISSION_MODE_ICON_NAMES,
  AGENT_CHAT_PERMISSION_MODES,
  type AgentChatPermissionMode
} from '../../../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { NativeChatPermissionModePicker } from './NativeChatPermissionModePicker'

afterEach(cleanup)

const EXPECTED = [
  { mode: 'ask', name: 'Ask for approval', icon: 'lucide-lock' },
  { mode: 'accept-edits', name: 'Accept edits', icon: 'lucide-file-pen-line' },
  { mode: 'auto', name: 'Approve for me', icon: 'lucide-key-round' },
  { mode: 'full-access', name: 'Full access', icon: 'lucide-lock-open' }
] as const satisfies readonly { mode: AgentChatPermissionMode; name: string; icon: string }[]

function expectOnlyModeIcon(root: ParentNode, icon: string): void {
  const shown = EXPECTED.filter((entry) => root.querySelector(`svg.${entry.icon}`))
  expect(shown.map((entry) => entry.icon)).toEqual([icon])
  expect(root.querySelector('svg.lucide-hand, svg[class*="lucide-shield"]')).toBeNull()
}

function renderPicker(
  current: AgentChatPermissionMode,
  appearance: 'icon' | 'compact' | 'form' = 'icon'
) {
  const onSelect = vi.fn()
  render(
    <TooltipProvider>
      <NativeChatPermissionModePicker
        current={current}
        modes={AGENT_CHAT_PERMISSION_MODES}
        appearance={appearance}
        onSelect={onSelect}
      />
    </TooltipProvider>
  )
  return { onSelect, trigger: screen.getByRole('button', { name: /^Permissions/ }) }
}

describe('permission mode icons', () => {
  it('names the lock and key family once for desktop and mobile', () => {
    expect(AGENT_CHAT_PERMISSION_MODE_ICON_NAMES).toEqual({
      ask: 'Lock',
      'accept-edits': 'FilePenLine',
      auto: 'KeyRound',
      'full-access': 'LockOpen'
    })
  })

  for (const appearance of ['icon', 'compact', 'form'] as const) {
    it.each(EXPECTED)(`shows $icon for $name on the ${appearance} trigger`, ({ mode, icon }) => {
      expectOnlyModeIcon(renderPicker(mode, appearance).trigger, icon)
    })
  }

  it('shows each icon in the popover and tints only Full access', async () => {
    const { onSelect, trigger } = renderPicker('ask')
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    const menu = await screen.findByRole('menu')
    const rows = within(menu).getAllByRole('menuitemradio')
    expect(rows).toHaveLength(EXPECTED.length)
    for (const [index, { mode, name, icon }] of EXPECTED.entries()) {
      const row = rows[index]!
      expect(row.textContent).toContain(name)
      expectOnlyModeIcon(row, icon)
      const tinted = row.querySelector(`svg.${icon}`)!.closest('.text-status-warning') !== null
      expect(tinted, name).toBe(mode === 'full-access')
    }
    fireEvent.click(rows[2]!)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('auto')
  })

  it.each(EXPECTED)('shows $icon for $name in agent settings', ({ mode, icon }) => {
    const { container } = render(<AgentPermissionChoiceName choice={mode} ownLabel="Own" />)
    expectOnlyModeIcon(container, icon)
  })

  it('shows the Ask lock in the settings preview and the feature tip', () => {
    const preview = render(<ChatSurfacePreview />)
    expectOnlyModeIcon(preview.container, 'lucide-lock')
    preview.unmount()
    const tip = render(<FeatureTipChatComposer draft={null} send="empty" />)
    expectOnlyModeIcon(tip.container, 'lucide-lock')
  })
})
