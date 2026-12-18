// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import {
  EMPTY_ACTIVITY_UNREAD_PROJECTION,
  publishActivityUnreadProjection,
  resetActivityUnreadProjectionForTest
} from '@/components/activity/inbox/activity-unread-projection'
import { FixturePeople, fixtureRequest, readySnapshot } from '@/component-fixtures/fixture-people'
import { FixtureNearby, lane, MAYA, nearbySnapshot } from '@/component-fixtures/fixture-nearby'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ActivityRailButton } from './ActivityRailButton'

afterEach(() => {
  cleanup()
  resetActivityUnreadProjectionForTest()
})

function renderBell(friend: boolean, direction: 'incoming' | 'outgoing') {
  const incoming = friend ? [fixtureRequest(1, 'Nina Park', 'incoming', null)] : []
  render(
    <TooltipProvider>
      <FixturePeople snapshot={readySnapshot([], { incoming })}>
        <FixtureNearby snapshot={nearbySnapshot({ requests: [lane(MAYA, direction)] })}>
          <ActivityRailButton tabStop />
        </FixtureNearby>
      </FixturePeople>
    </TooltipProvider>
  )
}

it('includes nearby comparisons in the native bell dot', async () => {
  renderBell(false, 'incoming')
  expect(await screen.findByText('Requests, 1 waiting')).toBeTruthy()
  expect(document.querySelector('.bg-activity-bell-dot')).toBeTruthy()
})

it('shows the unread Activity count and announces both kinds of pending requests', async () => {
  publishActivityUnreadProjection({ ...EMPTY_ACTIVITY_UNREAD_PROJECTION, count: 7 })
  renderBell(true, 'incoming')
  const desc = await screen.findByText('Requests, 2 waiting')
  const bell = screen.getByRole('button', { name: 'Activity, 7 unread' })
  expect(bell.getAttribute('aria-describedby')).toBe(desc.id)
  const pill = bell.querySelector('[data-unread-message-pill]')
  expect(pill?.textContent).toBe('7')
  expect(pill?.getAttribute('aria-label')).toBe('7 unread')
  expect(bell.querySelector('.bg-activity-bell-dot')).toBeTruthy()
})

it('does not flag a comparison requested by the local user', async () => {
  renderBell(false, 'outgoing')
  await screen.findByRole('button', { name: 'Activity' })
  expect(document.querySelector('.bg-activity-bell-dot')).toBeNull()
  expect(document.querySelector('[data-unread-message-pill]')).toBeNull()
})

it('shows no number while the projection has nothing unread, whatever else is pending', async () => {
  publishActivityUnreadProjection({ ...EMPTY_ACTIVITY_UNREAD_PROJECTION, pending: true })
  renderBell(false, 'outgoing')
  await screen.findByRole('button', { name: 'Activity' })
  expect(document.querySelector('[data-unread-message-pill]')).toBeNull()
})
