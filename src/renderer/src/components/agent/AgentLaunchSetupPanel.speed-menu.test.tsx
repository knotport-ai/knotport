// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentLaunchSetupPanel, type AgentLaunchSetupPanelProps } from './AgentLaunchSetupPanel'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'

afterEach(cleanup)

const ENTRY: AgentPickerEntry = {
  agent: 'codex',
  label: 'Codex',
  rows: [{ kind: 'cli', agent: 'codex', chat: true }],
  surfaces: ['chat'],
  defaultSurface: 'chat',
  terminal: {},
  structured: {},
  catalog: {
    origin: 'probe',
    fetchedAt: 1,
    models: ['gpt-a', 'gpt-b'].map((id) => ({
      id,
      label: id,
      isDefault: false,
      efforts: [],
      serviceTiers: [
        { value: 'fast', label: 'Fast' },
        { value: 'flex', label: 'Flex' }
      ]
    }))
  },
  catalogRead: 'settled',
  ownerKey: 'speed-menu'
}

type Overrides = Pick<
  AgentLaunchSetupPanelProps,
  'mode' | 'onUse' | 'onPickModel' | 'onDraftChange' | 'applyFooter'
>

function Panel({ onDraftChange, ...rest }: Overrides) {
  const [draft, setDraft] = useState<AgentPickerDraft>({
    agent: 'codex',
    surface: 'chat',
    choices: { model: 'gpt-a' }
  })
  const latest = useRef(draft)
  return (
    <TooltipProvider>
      <AgentLaunchSetupPanel
        {...rest}
        entry={ENTRY}
        draft={draft}
        getDraft={() => latest.current}
        onDraftChange={(next, edit) => {
          latest.current = next
          setDraft(next)
          onDraftChange(next, edit)
        }}
      />
    </TooltipProvider>
  )
}

const highlighted = () => document.querySelector('[cmdk-item][data-selected="true"]')

it.each([
  { name: 'a launch', mode: 'launch', footer: false },
  { name: 'a pick', mode: 'select', footer: false },
  { name: 'a pick with Apply', mode: 'select', footer: true }
] as const)(
  'Enter in the speed menu picks a speed and submits nothing: $name',
  async ({ mode, footer }) => {
    const onUse = vi.fn()
    const onPickModel = vi.fn()
    const onDraftChange = vi.fn()
    const onApply = vi.fn()
    render(
      <Panel
        {...{ mode, onUse, onPickModel, onDraftChange }}
        applyFooter={footer ? { canApply: true, onApply } : undefined}
      />
    )
    expect(highlighted()?.getAttribute('data-current')).toBe('true')

    const trigger = screen.getByRole('button', { name: 'Speed' })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'Enter' })
    const speed = async (name: string): Promise<HTMLElement> => {
      const item = await screen.findByRole('menuitemradio', { name })
      await waitFor(() => expect(document.activeElement).toBe(item))
      return item
    }
    fireEvent.keyDown(await speed('Standard'), { key: 'ArrowDown' })
    fireEvent.keyDown(await speed('Fast'), { key: 'ArrowDown' })
    const flex = await speed('Flex')
    // The row that Enter would submit is highlighted all along.
    expect(highlighted()?.getAttribute('data-current')).toBe('true')
    fireEvent.keyDown(flex, { key: 'Enter' })

    expect(onDraftChange).toHaveBeenCalledTimes(1)
    expect(onDraftChange.mock.lastCall?.[1]).toBe('speed')
    expect(onDraftChange.mock.lastCall?.[0].choices).toEqual({
      model: 'gpt-a',
      options: { serviceTier: 'flex' }
    })
    await screen.findByRole('button', { name: 'Speed: Flex' })
    for (const submitted of [onUse, onApply, onPickModel]) {
      expect(submitted).not.toHaveBeenCalled()
    }
  }
)

it('Enter in the search field still submits the highlighted current model', () => {
  const onApply = vi.fn()
  render(
    <Panel
      mode="select"
      onUse={vi.fn()}
      onDraftChange={vi.fn()}
      applyFooter={{ canApply: true, onApply }}
    />
  )
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
  expect(onApply).toHaveBeenCalledTimes(1)
})
