// @vitest-environment happy-dom
// An invite that waits for a Nearby request leads to that very request.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { lane, MAYA, nearbySnapshot, THEO } from '@/component-fixtures/fixture-nearby'
import { useAppStore } from '@/store'
import type { Person } from '../../../../shared/conversations/people'
import {
  NearbySourceContext,
  nearbyViewOf,
  type NearbySource
} from '../people/nearby/nearby-source'
import { closePeopleRequests } from '../people/people-requests-opening'
import { SidebarPeopleSection } from '../people/SidebarPeopleSection'
import { InviteDialogHost } from './InviteDialogHost'
import { closeInviteDialog, openJoinInvite } from './invite-dialog-store'
import {
  PERSONAL_PREVIEW,
  PERSONAL_TOKEN,
  renderInvites,
  SIGNED_IN,
  stubInvitesApi
} from './invite-test-fixtures'

beforeAll(() => import('./JoinInviteDialog'))
beforeEach(() => useAppStore.setState({ knotportProfileAuthStatus: SIGNED_IN }))
afterEach(() => {
  cleanup()
  act(() => {
    closeInviteDialog()
    closePeopleRequests()
  })
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function nearbySource(people: readonly Person[]): NearbySource {
  const view = nearbyViewOf(
    nearbySnapshot({ requests: people.map((person) => lane(person, 'outgoing')) })
  )
  return {
    getSnapshot: () => view,
    subscribe: () => () => {},
    resync: () => {},
    setVisible: async () => ({ ok: true as const }),
    request: async () => ({ ok: true as const }),
    decide: async () => ({ ok: true as const })
  }
}

function renderPeopleBehind(source: NearbySource): void {
  renderInvites(
    <NearbySourceContext.Provider value={source}>
      <button type="button">Elsewhere</button>
      <SidebarPeopleSection />
      <InviteDialogHost held={false} />
    </NearbySourceContext.Provider>
  )
}

async function accept(name: string, people: readonly Person[]): Promise<void> {
  stubInvitesApi({
    resolve: vi.fn(async () => ({
      ok: true as const,
      value: { ...PERSONAL_PREVIEW, inviter: { ...PERSONAL_PREVIEW.inviter!, name } }
    })),
    redeem: vi.fn(async () => ({
      ok: false as const,
      error: { kind: 'refused' as const, reason: 'nearby-confirmation' as const }
    }))
  })
  vi.stubGlobal('api', {
    ...window.api,
    ui: { ...window.api.ui, set: vi.fn().mockResolvedValue(undefined) }
  })
  renderPeopleBehind(nearbySource(people))
  screen.getByRole('button', { name: 'Elsewhere' }).focus()
  act(() => openJoinInvite(PERSONAL_TOKEN))
  fireEvent.click(await screen.findByRole('button', { name: 'Accept' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Open People' }))
  await screen.findByRole('dialog', { name: 'Requests' })
  await waitFor(() => expect(document.querySelector('[data-invite-dialog]')).toBeNull())
}

it('focuses the request of the person who sent the invite', async () => {
  await accept('Maya Chen', [THEO, MAYA])
  await waitFor(() =>
    expect(document.activeElement?.closest('[data-nearby-person]')).toBe(
      document.querySelector(`[data-nearby-person="${MAYA.id}"]`)
    )
  )
  expect(document.activeElement?.tagName).toBe('BUTTON')
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it.each([
  ['two others wait', [THEO, { ...MAYA, name: 'Maya C.' }]],
  ['two have that name', [{ ...THEO, name: 'Maya Chen' }, MAYA]],
  ['only someone else waits', [THEO]]
])('shows the waiting requests and picks none when %s', async (_name, people) => {
  await accept('Maya Chen', people)
  const panel = screen.getByRole('dialog', { name: 'Requests' })
  expect(panel.querySelectorAll('[data-nearby-person]')).toHaveLength(people.length)
  expect(panel.contains(document.activeElement)).toBe(true)
  expect(document.activeElement?.tagName).not.toBe('BUTTON')
})
