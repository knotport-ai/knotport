// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BotContextPermissionPills } from './BotContextPermissionPills'
import { BotContextAccessCard } from './BotContextAccessSection'

afterEach(() => {
  cleanup()
})

describe('BotContextPermissionPills', () => {
  it('renders all 4 permission pills with active state and description', () => {
    const onChange = vi.fn()
    render(
      <BotContextPermissionPills connectorName="Gmail" value="ask_on_write" onChange={onChange} />
    )

    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(4)
    expect(radios.map((el) => el.textContent)).toEqual([
      'Off',
      'Read',
      'Ask on write',
      'Auto write'
    ])
    expect(screen.getByRole('radio', { name: 'Ask on write' }).getAttribute('aria-checked')).toBe(
      'true'
    )
    expect(
      screen.getByText('Bot can read freely and asks for your approval before writing.')
    ).toBeTruthy()
  })

  it('fires onChange on click and supports keyboard arrow navigation', () => {
    const onChange = vi.fn()
    render(<BotContextPermissionPills connectorName="Gmail" value="read" onChange={onChange} />)

    fireEvent.click(screen.getByRole('radio', { name: 'Auto write' }))
    expect(onChange).toHaveBeenCalledWith('auto_write')

    fireEvent.keyDown(screen.getByRole('radio', { name: 'Read' }), { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith('ask_on_write')

    fireEvent.keyDown(screen.getByRole('radio', { name: 'Read' }), { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenCalledWith('off')
  })
})

it('shows both identities with one permission choice for the connector', () => {
  const rows = ['Research', 'Personal'].map((accountId) => ({
    connection: {
      connectorId: 'gmail',
      accountId,
      displayName: 'Gmail',
      accountLabel: accountId,
      status: 'connected' as const,
      capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true }
    },
    mode: 'read' as const
  }))
  const save = vi.fn()
  render(<BotContextAccessCard rows={rows} onChangeMode={save} />)
  expect(screen.getByText('Research')).toBeTruthy()
  expect(screen.getByText('Personal')).toBeTruthy()
  const trigger = screen.getByRole('button', { name: 'Gmail permission, Read' })
  fireEvent.pointerDown(trigger, { button: 0 })
  const options = screen.getAllByRole('menuitemradio')
  expect(options).toHaveLength(4)
  expect(trigger.closest('.bg-surface-raised')).toBeNull()
  for (const node of [trigger, ...options]) {
    expect(node.className).not.toMatch(/(?:^|\s)(?:border|ring|animate-pulse)\b/)
  }
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Ask on write/ }))
  expect(save).toHaveBeenCalledWith('gmail', 'ask_on_write')
})

it('retains keyboard focus and blocks pending permission changes', () => {
  const save = vi.fn()
  const props = { connectorName: 'GitHub', value: 'read' as const, onChange: save }
  const { rerender } = render(<BotContextPermissionPills {...props} />)
  const read = screen.getByRole('radio', { name: 'Read' })
  expect(read.classList.contains('focus-visible:ring-2')).toBe(true)
  fireEvent.keyDown(read, { key: 'End' })
  expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Auto write' }))
  expect(save).toHaveBeenCalledWith('auto_write')
  rerender(<BotContextPermissionPills {...props} disabled />)
  for (const radio of screen.getAllByRole('radio')) {
    expect(radio.hasAttribute('disabled')).toBe(true)
    fireEvent.click(radio)
  }
  expect(save).toHaveBeenCalledTimes(1)
})
