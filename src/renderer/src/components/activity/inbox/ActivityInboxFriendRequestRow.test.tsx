// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PeopleSourceContext, type PeopleSource } from '@/components/people/people-source'
import { AccountIdSchema, ContactRequestIdSchema } from '../../../../../shared/conversations/people'
import type { ContactRequestView, PeopleSnapshot } from '@/components/people/people-view-model'
import { FixtureNearby, nearbySnapshot } from '@/component-fixtures/fixture-nearby'
import { FriendRequestEntryRow } from './ActivityInboxFriendRequestRow'
import { ActivityUnreadProjectionHost } from './ActivityUnreadProjectionHost'
import {
  resetActivityUnreadProjectionForTest,
  selectActivityNeedsYouCount,
  useActivityUnreadProjection
} from './activity-unread-projection'

vi.mock('@/lib/window-activity/use-now', () => ({
  useNow: () => 1_700_000_060_000
}))

const INCOMING_REQUEST: ContactRequestView = {
  id: ContactRequestIdSchema.parse('req_friend_1'),
  direction: 'incoming',
  person: {
    id: AccountIdSchema.parse('acct_shu'),
    name: 'Sam York',
    handle: '@samyork',
    face: { kind: 'generated', seed: 'seed-shu' }
  },
  note: null,
  sentAt: 1_700_000_000_000
}

function makePeopleSource(
  incoming: readonly ContactRequestView[],
  answerRequest = vi.fn<PeopleSource['answerRequest']>(async () => {})
): {
  source: PeopleSource
  answerRequest: ReturnType<typeof vi.fn<PeopleSource['answerRequest']>>
} {
  const snapshot: PeopleSnapshot = {
    kind: 'ready',
    connection: 'connected',
    accountId: AccountIdSchema.parse('acct_me'),
    myHandle: '@me',
    contacts: [],
    incoming,
    outgoing: []
  }
  const source: PeopleSource = {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    refresh: () => {},
    findPerson: async () => null,
    sendRequest: async () => 'requested',
    answerRequest,
    setUseMyAgents: async () => {},
    removeContact: async () => {}
  }
  return { source, answerRequest }
}

function ActivityUnreadProbe(): React.JSX.Element {
  const projection = useActivityUnreadProjection()
  return (
    <div>
      <span data-testid="bell-count">{selectActivityNeedsYouCount(projection)}</span>
      <span data-testid="activity-unread-count">{projection.count}</span>
      <span data-testid="activity-unread-keys">
        {projection.unread.map((entry) => entry.key).join(',')}
      </span>
    </div>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  resetActivityUnreadProjectionForTest()
})

describe('ActivityInbox incoming friend requests', () => {
  it('renders incoming friend request row with Accept and Decline actions', async () => {
    const { source, answerRequest } = makePeopleSource([INCOMING_REQUEST])

    render(
      <PeopleSourceContext.Provider value={source}>
        <div role="list">
          <FriendRequestEntryRow
            entry={{
              kind: 'friend-request',
              key: `friend-request:${INCOMING_REQUEST.id}`,
              at: INCOMING_REQUEST.sentAt,
              request: INCOMING_REQUEST
            }}
            isFirst
            selected={false}
            onOpened={() => {}}
          />
        </div>
      </PeopleSourceContext.Provider>
    )

    expect(screen.getByText('Sam York')).toBeTruthy()
    expect(screen.getByText('Sam York sent you a friend request')).toBeTruthy()
    expect(screen.getByText('Friend request · @samyork')).toBeTruthy()
    expect(
      screen.getByRole('img', { name: 'Friend request' }).getAttribute('data-bot-item-status')
    ).toBe('needs_you')

    const acceptBtn = screen.getByRole('button', { name: 'Accept' })
    const declineBtn = screen.getByRole('button', { name: 'Decline' })

    fireEvent.click(acceptBtn)
    await waitFor(() => {
      expect(answerRequest).toHaveBeenCalledWith(INCOMING_REQUEST.id, 'accept')
    })

    fireEvent.click(declineBtn)
    await waitFor(() => {
      expect(answerRequest).toHaveBeenCalledWith(INCOMING_REQUEST.id, 'reject')
    })
  })

  it('lists an incoming friend request under Unreads and leaves the bell clear', () => {
    const { source } = makePeopleSource([INCOMING_REQUEST])

    render(
      <PeopleSourceContext.Provider value={source}>
        <FixtureNearby snapshot={nearbySnapshot()}>
          <ActivityUnreadProjectionHost />
          <ActivityUnreadProbe />
        </FixtureNearby>
      </PeopleSourceContext.Provider>
    )

    expect(screen.getByTestId('bell-count').textContent).toBe('0')
    expect(screen.getByTestId('activity-unread-count').textContent).toBe('1')
    expect(screen.getByTestId('activity-unread-keys').textContent).toBe(
      `friend-request:${INCOMING_REQUEST.id}`
    )
  })
})
