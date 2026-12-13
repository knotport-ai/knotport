// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BotContextPermissionPills } from './BotContextPermissionPills'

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
