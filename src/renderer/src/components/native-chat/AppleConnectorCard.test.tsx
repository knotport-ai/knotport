// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AppleAccessRequest, AppleAuthorization } from '../../../../shared/bots/apple-events'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { AppleConnectorCard } from './AppleConnectorCard'

const state = vi.hoisted(
  (): { authorization: AppleAuthorization; granted: boolean; actions: string[] } => ({
    authorization: 'notDetermined',
    granted: false,
    actions: []
  })
)
vi.mock('./NativeChatOfferActions', () => ({ useNativeChatOffer: () => ({}) }))
vi.mock('@/lib/bot-hosts', async (original) => ({
  ...(await original<object>()),
  callBotRpc: async (_bot: unknown, _method: string, { action }: AppleAccessRequest) => {
    if (action !== 'status') {
      state.actions.push(action)
    }
    if (action === 'connect') {
      state.authorization = 'fullAccess'
      state.granted = true
    }
    if (action === 'disconnect') {
      state.granted = false
    }
    return { authorization: state.authorization, granted: state.granted }
  }
}))
afterEach(() => {
  cleanup()
  state.authorization = 'notDetermined'
  state.actions = []
  state.granted = false
})
it('only requests access after Continue and disconnects without changing OS access', async () => {
  render(<AppleConnectorCard bot={fixtureCos} source="apple-calendar" messageId="offer" />)
  const button = await screen.findByRole('button', { name: 'Connect Apple Calendar' })
  fireEvent.click(button)
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(state.actions).toEqual([])
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await screen.findByText('Connected')
  expect(state.actions).toEqual(['connect'])
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
  await screen.findByRole('button', { name: 'Connect Apple Calendar' })
  expect(state.authorization).toBe('fullAccess')
  expect(state.actions).toEqual(['connect', 'disconnect'])
})
it('offers System Settings for denial and rechecks when the user comes back', async () => {
  state.authorization = 'denied'
  render(<AppleConnectorCard bot={fixtureCos} source="apple-reminders" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Open System Settings' }))
  expect(state.actions).toEqual(['settings'])
  state.authorization = 'fullAccess'
  fireEvent.focus(window)
  await screen.findByRole('button', { name: 'Connect Apple Reminders' })
  expect(state.granted).toBe(false)
})
it('does not offer a prompt when access is restricted', async () => {
  state.authorization = 'restricted'
  render(<AppleConnectorCard bot={fixtureCos} source="apple-calendar" />)
  await screen.findByText('Access restricted by macOS')
  expect(screen.queryByRole('button')).toBeNull()
})
