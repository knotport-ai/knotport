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

it('keeps the rail bell clear for friend requests, nearby comparisons and unread activity', () => {
  publishActivityUnreadProjection({ ...EMPTY_ACTIVITY_UNREAD_PROJECTION, count: 7 })
  renderBell(true, 'incoming')
  const bell = screen.getByRole('button', { name: 'Activity' })
  expect(bell.querySelector('.bg-activity-bell-dot')).toBeNull()
  expect(bell.querySelector('[data-unread-message-pill]')).toBeNull()
})

it('overlays a number for requests awaiting action', () => {
  publishActivityUnreadProjection({ ...EMPTY_ACTIVITY_UNREAD_PROJECTION, count: 8, approvals: 7 })
  renderBell(false, 'outgoing')
  const bell = screen.getByRole('button', { name: 'Activity, 7 awaiting action' })
  const pill = bell.querySelector('[data-unread-message-pill]')
  expect(pill?.textContent).toBe('7')
  expect(pill?.getAttribute('aria-label')).toBe('7 awaiting action')
  expect(pill?.classList.contains('absolute')).toBe(true)
  expect(bell.querySelector('svg')?.getAttribute('class')).not.toMatch(/translate-[xy]/)
})

it('shows no badge while agent requests are still loading', () => {
  publishActivityUnreadProjection({ ...EMPTY_ACTIVITY_UNREAD_PROJECTION, pending: true })
  renderBell(false, 'outgoing')
  expect(
    screen.getByRole('button', { name: 'Activity' }).querySelector('[data-unread-message-pill]')
  ).toBeNull()
})
