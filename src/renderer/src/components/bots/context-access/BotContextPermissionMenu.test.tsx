// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotContextPermissionMenu } from './BotContextPermissionMenu'

afterEach(cleanup)

const props = { connectorName: 'Gmail', value: 'read', disabled: false, saving: false } as const

it('explains each mode only once open, and commits only on keyboard confirmation', async () => {
  const save = vi.fn()
  const { container } = render(<BotContextPermissionMenu {...props} onChange={save} />)
  const trigger = screen.getByRole('button', { name: 'Bot access for Gmail, Read' })
  expect(screen.queryByText('Search and read only.')).toBeNull()
  fireEvent.keyDown(trigger, { key: ' ' })
  const options = await screen.findAllByRole('menuitemradio')
  expect(options).toHaveLength(4)
  expect(container.contains(options[0]!)).toBe(false)
  expect(options[1]!.getAttribute('aria-checked')).toBe('true')
  expect(options[1]!.textContent).toContain('Search and read only.')
  await waitFor(() => expect(document.activeElement).toBe(options[0]))
  fireEvent.keyDown(options[0]!, { key: 'End' })
  await waitFor(() => expect(document.activeElement).toBe(options[3]))
  fireEvent.keyDown(options[3]!, { key: 'ArrowUp' })
  await waitFor(() => expect(document.activeElement).toBe(options[2]))
  expect(save).not.toHaveBeenCalled()
  fireEvent.keyDown(options[2]!, { key: 'Enter' })
  expect(save).toHaveBeenCalledExactlyOnceWith('ask_on_write')
})

it.each([{ disabled: true }, { saving: true }])('stays shut while %o', (state) => {
  render(<BotContextPermissionMenu {...props} {...state} onChange={vi.fn()} />)
  const trigger = screen.getByRole('button')
  expect(trigger.hasAttribute('disabled')).toBe(true)
  fireEvent.keyDown(trigger, { key: 'Enter' })
  expect(screen.queryByRole('menu')).toBeNull()
})
