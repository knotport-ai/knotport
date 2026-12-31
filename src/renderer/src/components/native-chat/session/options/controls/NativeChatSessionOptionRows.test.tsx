// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import {
  NativeChatSessionEffortDock,
  NativeChatSessionOptionChips,
  NativeChatSessionOptionRows
} from './NativeChatSessionOptionRows'

afterEach(cleanup)

const base = { transport: 'agent-session', settable: true, valueSource: 'applied' } as const
const effort = (choices: string[]): SessionOptionDescriptor => ({
  ...base,
  id: 'effort',
  label: 'Effort',
  category: 'thought_level',
  kind: {
    type: 'select',
    currentValue: choices[0],
    choices: choices.map((value) => ({ value, label: value }))
  }
})
const FAST: SessionOptionDescriptor = {
  ...base,
  id: 'fastMode',
  label: 'Fast mode',
  kind: { type: 'boolean', currentValue: false }
}
const TIERS: SessionOptionDescriptor = {
  ...base,
  id: 'serviceTier',
  label: 'Speed',
  kind: {
    type: 'select',
    currentValue: 'default',
    choices: [
      { value: 'default', label: 'Standard' },
      { value: 'priority', label: 'Fast' },
      { value: 'flex', label: 'Flex' }
    ]
  }
}

const PENDING: ReadonlySet<string> = new Set()

function renderParts(options: SessionOptionDescriptor[]) {
  const onSet = vi.fn()
  const onAction = vi.fn()
  const parts = { options, pendingIds: PENDING, onSet }
  const { container } = render(
    <>
      <div data-part="chips">
        <NativeChatSessionOptionChips {...parts} onAction={onAction} />
      </div>
      <div data-part="rows">
        <NativeChatSessionOptionRows {...parts} shownReason={null} onAction={onAction} />
      </div>
      <NativeChatSessionEffortDock {...parts} />
    </>
  )
  const part = (name: string) => container.querySelector(`[data-part="${name}"]`)!
  return { onSet, onAction, chips: part('chips'), rows: part('rows') }
}

it('leaves no chips or rows for a model with nothing to set, and keeps the effort row', () => {
  for (const options of [[], [effort(['low'])]]) {
    const { chips, rows } = renderParts(options)
    expect(chips.childElementCount).toBe(0)
    expect(rows.childElementCount).toBe(0)
    expect(screen.getByRole('slider').getAttribute('aria-disabled')).toBe('true')
    cleanup()
  }
})

it('puts Ultracode and Fast in the header and the levels on the slider', () => {
  const { chips, rows, onSet } = renderParts([
    effort(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode']),
    FAST
  ])
  expect([...chips.querySelectorAll('button')].map((chip) => chip.textContent)).toEqual([
    'Ultracode',
    'Fast'
  ])
  expect(chips.querySelector('svg.lucide-zap')).not.toBeNull()
  expect(rows.childElementCount).toBe(0)
  expect(screen.getByRole('slider').getAttribute('aria-valuemax')).toBe('4')
  fireEvent.click(screen.getByRole('button', { name: 'Fast' }))
  expect(onSet).toHaveBeenLastCalledWith(FAST, true)
})

it('keeps a Fast of unknown state in the header, as a command and not a switch', () => {
  const command: SessionOptionDescriptor = {
    ...FAST,
    valueSource: 'unknown',
    action: { type: 'toggle-command' }
  }
  const { chips, rows, onSet, onAction } = renderParts([command])
  const chip = chips.querySelector('button')
  expect(chip?.textContent).toBe('Fast')
  expect(chip?.getAttribute('aria-label')).toBe('Toggle fast mode')
  expect(chip?.hasAttribute('aria-pressed')).toBe(false)
  expect(rows.childElementCount).toBe(0)
  fireEvent.click(chip!)
  expect(onAction).toHaveBeenCalledWith(command)
  expect(onSet).not.toHaveBeenCalled()
})

it('opens a list from the header for a model with more speeds than Fast', () => {
  const { chips } = renderParts([effort(['low', 'medium', 'high']), TIERS])
  expect(
    chips.querySelector('[data-option-id="serviceTier"] [aria-haspopup="menu"]')
  ).not.toBeNull()
})

it('gives every other option a row under the list', () => {
  const thinking: SessionOptionDescriptor = {
    ...base,
    id: 'thinking',
    label: 'Thinking',
    kind: { type: 'boolean', currentValue: true }
  }
  const { chips, rows, onSet } = renderParts([effort(['low', 'high']), thinking])
  expect(chips.childElementCount).toBe(0)
  expect(rows.textContent).toBe('Thinking')
  fireEvent.click(screen.getByRole('switch'))
  expect(onSet).toHaveBeenLastCalledWith(thinking, false)
})

it("shows Default for a launch draft's sentinel stop and no level for an unreported live one", () => {
  const unset = (choices: string[]): SessionOptionDescriptor => {
    const descriptor = effort(choices)
    return descriptor.kind.type === 'select'
      ? {
          ...descriptor,
          valueSource: 'unknown',
          kind: { ...descriptor.kind, currentValue: undefined }
        }
      : descriptor
  }
  renderParts([unset(['__text_action_default__', 'low', 'high'])])
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('__text_action_default__')
  cleanup()
  renderParts([unset(['default', 'low', 'high'])])
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('Not set')
})
