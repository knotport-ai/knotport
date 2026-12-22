// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as hosts from '@/lib/bot-hosts'
import { empty } from '../bot-connectors-host-fixture'
import { BotContextAccessCard, BotContextAccessSection } from './BotContextAccessSection'

const connection = {
  connectorId: 'gmail',
  accountId: 'studio',
  accountLabel: 'Studio inbox',
  displayName: 'Gmail',
  status: 'connected' as const,
  capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true }
}
const rows = [{ connection, mode: 'read' as const }]

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('keeps the narrow panel control compact and commits only on keyboard confirmation', async () => {
  const save = vi.fn()
  const { container } = render(
    <div style={{ width: 340 }}>
      <BotContextAccessCard rows={rows} onChangeMode={save} />
    </div>
  )
  const trigger = screen.getByRole('button', { name: 'Bot access for Gmail, Read' })
  expect(screen.getByText('Account status')).toBeTruthy()
  expect(screen.getByText('Bot access')).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.queryByText('Search and read only.')).toBeNull()
  fireEvent.keyDown(trigger, { key: ' ' })
  const options = await screen.findAllByRole('menuitemradio')
  expect(options).toHaveLength(4)
  expect(container.contains(options[0])).toBe(false)
  expect(options[1].getAttribute('aria-checked')).toBe('true')
  expect(options[1].textContent).toContain('Search and read only.')
  await waitFor(() => expect(document.activeElement).toBe(options[0]))
  fireEvent.keyDown(options[0], { key: 'End' })
  await waitFor(() => expect(document.activeElement).toBe(options[3]))
  fireEvent.keyDown(options[3], { key: 'Home' })
  await waitFor(() => expect(document.activeElement).toBe(options[0]))
  fireEvent.keyDown(options[0], { key: 'ArrowDown' })
  await waitFor(() => expect(document.activeElement).toBe(options[1]))
  fireEvent.keyDown(options[1], { key: 'ArrowDown' })
  await waitFor(() => expect(document.activeElement).toBe(options[2]))
  expect(save).not.toHaveBeenCalled()
  fireEvent.keyDown(options[2], { key: 'Enter' })
  expect(save).toHaveBeenCalledExactlyOnceWith('gmail', 'ask_on_write')
})

it('prevents edits while read-only and preserves per-account connection status', () => {
  render(<BotContextAccessCard disabled rows={rows} onChangeMode={vi.fn()} />)
  const trigger = screen.getByRole('button')
  expect(trigger.hasAttribute('disabled')).toBe(true)
  fireEvent.pointerDown(trigger, { button: 0 })
  fireEvent.keyDown(trigger, { key: 'Enter' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(screen.getByText('Connected')).toBeTruthy()
  expect(screen.getByText('Studio inbox')).toBeTruthy()
})

it('disables pending permissions and restores the last saved mode on failure', async () => {
  const pending = Promise.withResolvers<never>()
  const error = vi.spyOn(toast, 'error').mockImplementation(() => 0)
  const rpc = vi
    .spyOn(hosts, 'callBotRpc')
    .mockResolvedValueOnce({ connections: [connection] })
    .mockResolvedValueOnce({ permissions: [{ connectorId: 'gmail', mode: 'read' }] })
    .mockReturnValueOnce(pending.promise)
  render(<BotContextAccessSection bot={empty} settingsPage />)
  const trigger = await screen.findByRole('button', { name: 'Bot access for Gmail, Read' })
  fireEvent.pointerDown(trigger, { button: 0 })
  fireEvent.click(await screen.findByRole('menuitemradio', { name: /Auto write/ }))
  expect(rpc).toHaveBeenLastCalledWith(empty, 'contextAdapters.setBotPermission', {
    botId: empty.id,
    connectorId: 'gmail',
    mode: 'auto_write'
  })
  expect(trigger.textContent?.trim()).toBe('Auto write')
  expect(trigger.hasAttribute('disabled')).toBe(true)
  pending.reject(new Error('Save failed'))
  await waitFor(() => expect(trigger.textContent?.trim()).toBe('Read'))
  expect(trigger.hasAttribute('disabled')).toBe(false)
  expect(error).toHaveBeenCalledOnce()
})

it('says an access nobody chose is the default, until the owner picks one', async () => {
  vi.spyOn(hosts, 'callBotRpc')
    .mockResolvedValueOnce({ connections: [connection] })
    .mockResolvedValueOnce({
      permissions: [{ connectorId: 'gmail', mode: 'ask_on_write', origin: 'baseline' }]
    })
    .mockResolvedValueOnce({})
  render(<BotContextAccessSection bot={empty} settingsPage />)
  expect(await screen.findByText('Default')).toBeTruthy()
  fireEvent.pointerDown(screen.getByRole('button', { name: /Bot access for Gmail/ }), { button: 0 })
  fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Read/ }))
  await waitFor(() => expect(screen.queryByText('Default')).toBeNull())
})
