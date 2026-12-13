// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { NativeChatEffortControl } from './NativeChatEffortControl'

afterEach(cleanup)

const LEVELS = ['low', 'medium', 'high'].map((value) => ({ value, label: value }))

const unreported = (over: Partial<SessionOptionDescriptor> = {}): SessionOptionDescriptor => ({
  id: 'effort',
  label: 'Effort',
  category: 'thought_level',
  transport: 'agent-session',
  settable: true,
  valueSource: 'unknown',
  kind: { type: 'select', choices: LEVELS },
  ...over
})

function renderControl(descriptor: SessionOptionDescriptor, gone = false) {
  const onSet = vi.fn()
  const { container } = render(
    <NativeChatEffortControl
      descriptor={descriptor}
      gone={gone}
      busy={false}
      reason={null}
      part="slider"
      onSet={onSet}
    />
  )
  return {
    onSet,
    container,
    group: screen.queryByRole('radiogroup'),
    radios: screen.queryAllByRole('radio')
  }
}

it('renders segmented pills with no level claimed when effort is unreported', () => {
  const { group, radios, onSet } = renderControl(unreported())
  expect(group).not.toBeNull()
  expect(radios.map((r) => r.textContent)).toEqual(['Low', 'Med', 'High'])
  expect(radios.every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true)
  fireEvent.keyDown(radios[0], { key: 'ArrowRight' })
  expect(onSet).toHaveBeenLastCalledWith('low')
})

it('marks the active effort segment when reported', () => {
  const descriptor = unreported({
    valueSource: 'reported',
    kind: { type: 'select', choices: LEVELS, currentValue: 'medium' }
  })
  const { radios, onSet } = renderControl(descriptor)
  expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
  fireEvent.click(radios[2])
  expect(onSet).toHaveBeenCalledWith('high')
})

it('renders null when <= 1 effort level exists, disabled, or gone', () => {
  for (const [desc, isGone] of [
    [unreported({ kind: { type: 'select', choices: [] } }), false],
    [
      unreported({
        kind: { type: 'select', choices: [{ value: 'low', label: 'low' }], currentValue: 'low' }
      }),
      false
    ],
    [unreported({ settable: false, disabledReason: 'models-loading' }), false],
    [
      unreported({
        settable: false,
        kind: {
          type: 'select',
          choices: [{ value: 'arguments', label: 'Set by Arguments' }],
          currentValue: 'arguments'
        }
      }),
      false
    ],
    [unreported(), true]
  ] as const) {
    const { container, group } = renderControl(desc, isGone)
    expect(group).toBeNull()
    expect(container.firstChild).toBeNull()
    cleanup()
  }
})
