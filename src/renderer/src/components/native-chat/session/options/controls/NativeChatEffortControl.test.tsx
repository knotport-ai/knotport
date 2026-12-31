// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { NativeChatEffortDock, NativeChatUltracodeToggle } from './NativeChatEffortControl'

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

const reported = (currentValue: string, choices = LEVELS): SessionOptionDescriptor =>
  unreported({ valueSource: 'reported', kind: { type: 'select', choices, currentValue } })

function renderDock(
  descriptor: SessionOptionDescriptor | undefined,
  props: Partial<Parameters<typeof NativeChatEffortDock>[0]> = {}
) {
  const onSet = vi.fn()
  const { container } = render(
    <NativeChatEffortDock descriptor={descriptor} busy={false} onSet={onSet} {...props} />
  )
  return { onSet, container, slider: screen.getByRole('slider', { name: 'Effort' }) }
}

it('claims no level when effort is unreported, and the first step picks the weakest', () => {
  const { slider, onSet } = renderDock(unreported())
  expect(slider.getAttribute('aria-valuetext')).toBe('Not set')
  expect(slider.hasAttribute('aria-disabled')).toBe(false)
  fireEvent.keyDown(slider, { key: 'ArrowRight' })
  expect(onSet).toHaveBeenLastCalledWith('low')
})

it('shows the reported level', () => {
  const { slider, container } = renderDock(reported('medium'))
  expect(slider.getAttribute('aria-valuetext')).toBe('Medium')
  expect(container.querySelector('[data-effort-readout]')?.textContent).toBe('Med')
})

it('stays in place, disabled, and says why there is nothing to set', () => {
  const cases: [SessionOptionDescriptor | undefined, string, boolean?][] = [
    [undefined, 'Not configurable for this model'],
    [unreported({ kind: { type: 'select', choices: [] } }), 'Not configurable for this model'],
    [reported('low', [LEVELS[0]]), 'Not configurable for this model'],
    [unreported({ settable: false, disabledReason: 'models-loading' }), 'Loading models…'],
    [
      {
        ...reported('arguments', [{ value: 'arguments', label: 'Set by your Arguments' }]),
        settable: false
      },
      'Set by your Arguments'
    ],
    [undefined, '', true]
  ]
  for (const [descriptor, note, loading] of cases) {
    const { slider, container } = renderDock(descriptor, { loading })
    expect(slider.getAttribute('aria-disabled')).toBe('true')
    expect(container.textContent).toContain(note)
    if (loading) {
      expect(container.textContent).not.toContain('Not configurable')
    }
    cleanup()
  }
})

const WITH_ULTRACODE = [...LEVELS, { value: 'ultracode', label: 'Ultracode' }]

it('dims the slider under Ultracode but keeps the level it returns to', () => {
  const onSet = vi.fn()
  const parts = (value: string) => (
    <>
      <NativeChatUltracodeToggle
        descriptor={reported(value, WITH_ULTRACODE)}
        busy={false}
        onSet={onSet}
      />
      <NativeChatEffortDock
        descriptor={reported(value, WITH_ULTRACODE)}
        busy={false}
        onSet={onSet}
      />
    </>
  )
  const { rerender } = render(parts('medium'))
  const toggle = screen.getByRole('button', { name: 'Ultracode' })
  fireEvent.click(toggle)
  expect(onSet).toHaveBeenLastCalledWith('ultracode')

  rerender(parts('ultracode'))
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  const slider = screen.getByRole('slider')
  expect(slider.getAttribute('aria-valuetext')).toBe('Medium')
  expect(slider.className).toContain('opacity-45')
  fireEvent.click(toggle)
  expect(onSet).toHaveBeenLastCalledWith('medium')
})
