// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { useAppStore } from '@/store'
import { dialog, fakeHost, pickFromMenu, renderConnections } from './connections-page-test-harness'

let host = fakeHost()
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (target: unknown, method: string, params?: Record<string, unknown>) =>
    host.call(target, method, params)
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

beforeEach(() => {
  host = fakeHost()
})
afterEach(cleanup)

const refreshPreflightStatus = vi.fn(async () => {})
const checkLinearConnection = vi.fn(async () => {})
beforeEach(() => {
  refreshPreflightStatus.mockClear()
  checkLinearConnection.mockClear()
  useAppStore.setState({ refreshPreflightStatus, checkLinearConnection })
})

const GH_NOTE = /This also signs out gh in your terminal/

async function openRevoke(name: string) {
  renderConnections()
  await screen.findAllByRole('button', { name: /^Who can use/ })
  const [more] = await screen.findAllByRole('button', { name: `More actions for ${name}` })
  await pickFromMenu(more!, 'Revoke…')
  return dialog()
}
const disconnects = () => host.calls('contextAdapters.disconnectConnector')

describe('revoking an account', () => {
  it('stops one bot everywhere it uses the account and leaves the account signed in', async () => {
    const revoke = await openRevoke('Google')
    fireEvent.click(revoke.getByRole('radio', { name: /Planner/ }))
    fireEvent.click(revoke.getByRole('button', { name: 'Stop access' }))
    await waitFor(() =>
      expect(host.calls('contextAdapters.setBotPermission')).toEqual(
        ['gmail', 'google_calendar', 'google_drive'].map((connectorId) => ({
          botId: 'planner',
          connectorId,
          mode: 'off'
        }))
      )
    )
    expect(disconnects()).toEqual([])
  })

  it.each([
    ['Sign out on this computer', 'Sign out', 'this_computer'],
    ['Revoke at Google', 'Revoke', 'provider']
  ])('%s', async (level, action, scope) => {
    const revoke = await openRevoke('Google')
    fireEvent.click(revoke.getByRole('radio', { name: level }))
    expect(revoke.queryByText(GH_NOTE)).toBeNull()
    fireEvent.click(revoke.getByRole('button', { name: action }))
    await waitFor(() =>
      expect(disconnects()).toEqual([
        { connectorId: 'gmail', accountId: 'alex@example.com', scope }
      ])
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('says GitHub signs gh out too, and where to revoke it', async () => {
    const revoke = await openRevoke('GitHub')
    expect(revoke.queryByText(GH_NOTE)).toBeNull()
    fireEvent.click(revoke.getByRole('radio', { name: 'Sign out on this computer' }))
    expect(revoke.getByText(GH_NOTE).textContent).toContain('@octo-owner')
    expect(revoke.getByRole('radio', { name: 'Revoke at GitHub' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(revoke.getByText(/GitHub can’t be revoked from here/)).toBeTruthy()
    expect(revoke.getByRole('link', { name: 'Open GitHub' }).getAttribute('href')).toBe(
      'https://github.com/settings/applications'
    )
    fireEvent.click(revoke.getByRole('button', { name: 'Sign out of GitHub and gh' }))
    await waitFor(() =>
      expect(disconnects()).toEqual([
        { connectorId: 'github', accountId: 'octo-owner', scope: 'this_computer' }
      ])
    )
    // The gh CLI row under the account reads the same sign-in, so it is asked again.
    await waitFor(() => expect(refreshPreflightStatus).toHaveBeenCalledWith({ force: true }))
  })

  it('turns signing out off when an environment variable holds the sign-in', async () => {
    const reason = 'This GitHub sign-in comes from GH_TOKEN in Knotport’s environment.'
    host = fakeHost({
      'contextAdapters.disconnectConnector': () => {
        throw new Error(reason)
      }
    })
    const revoke = await openRevoke('GitHub')
    const signOut = revoke.getByRole('radio', { name: 'Sign out on this computer' })
    fireEvent.click(signOut)
    fireEvent.click(revoke.getByRole('button', { name: 'Sign out of GitHub and gh' }))
    expect(await revoke.findByText(reason)).toBeTruthy()
    expect(signOut.hasAttribute('disabled')).toBe(true)
  })

  it('signs an account only Knotport holds out without naming a computer', async () => {
    const revoke = await openRevoke('Linear')
    fireEvent.click(revoke.getByRole('radio', { name: 'Sign out on this computer' }))
    fireEvent.click(revoke.getByRole('button', { name: 'Sign out' }))
    await waitFor(() =>
      expect(disconnects()).toEqual([{ connectorId: 'linear', accountId: 'example-workspace' }])
    )
    await waitFor(() => expect(checkLinearConnection).toHaveBeenCalledWith(true))
    expect(refreshPreflightStatus).not.toHaveBeenCalled()
  })
})
