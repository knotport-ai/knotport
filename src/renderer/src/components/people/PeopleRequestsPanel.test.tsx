// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createFixturePeopleSource,
  fixtureRequest,
  readySnapshot
} from '@/component-fixtures/fixture-people'
import { lane, MAYA, THEO, nearbySnapshot } from '@/component-fixtures/fixture-nearby'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { NearbySourceContext, nearbyViewOf, type NearbySource } from './nearby/nearby-source'
import type { NearbyView } from './nearby/nearby-view-model'
import { PeopleSourceContext } from './people-source'
import { SidebarPeopleSection } from './SidebarPeopleSection'

const incoming = fixtureRequest(1, 'Nina Park', 'incoming', 'We met at the map workshop.')
const outgoing = fixtureRequest(2, 'Leo Martin', 'outgoing', null)
const button = (name: string | RegExp) => screen.getByRole('button', { name })

function nearbySource(view?: NearbyView | null) {
  const decide = vi.fn<NearbySource['decide']>(async () => ({ ok: true }))
  const nearby: NearbySource | null =
    view === undefined
      ? null
      : {
          getSnapshot: () => view,
          subscribe: () => () => {},
          resync: vi.fn(),
          setVisible: async () => ({ ok: true }),
          request: async () => ({ ok: true }),
          decide
        }
  return { nearby, decide }
}

function show(snapshot = readySnapshot([]), view?: NearbyView | null, width = 292) {
  const people = createFixturePeopleSource(snapshot, { delayMs: 0 })
  const { nearby, decide } = nearbySource(view)
  vi.stubGlobal('api', { ...window.api, ui: { set: vi.fn().mockResolvedValue(undefined) } })
  useAppStore.setState({ sidebarWidth: width })
  render(
    <TooltipProvider>
      <PeopleSourceContext.Provider value={people}>
        <NearbySourceContext.Provider value={nearby}>
          <div style={{ width }}>
            <SidebarPeopleSection />
          </div>
        </NearbySourceContext.Provider>
      </PeopleSourceContext.Provider>
    </TooltipProvider>
  )
  return { people, decide }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('PeopleRequestsPanel', () => {
  it.each([220, 292])(
    'keeps the trigger in the header at %i px and opens below it',
    async (width) => {
      show(readySnapshot([], { incoming: [incoming] }), undefined, width)
      const header = screen.getByText('People').closest('[data-sidebar-section-header]')
      const trigger = button('Requests, 1 waiting')
      expect(header?.contains(trigger)).toBe(true)
      expect(trigger.textContent).toBe('Requests1')
      expect(header?.querySelector('[aria-label="Add a person"]')).toBeTruthy()
      fireEvent.click(button('Collapse People'))
      expect(button('Requests, 1 waiting')).toBe(trigger)
      fireEvent.click(button('Expand People'))
      fireEvent.click(trigger)
      const panel = await screen.findByRole('dialog', { name: 'Requests' })
      expect(panel.getAttribute('data-side')).toBe('bottom')
      expect(within(panel).getByText('Nina Park')).toBeTruthy()
      fireEvent.click(within(panel).getByRole('button', { name: 'Close' }))
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
    }
  )
  it('caps the visual badge while preserving the full waiting count for assistive technology', () => {
    const requests = Array.from({ length: 101 }, (_, i) =>
      fixtureRequest(i, 'Nina Park', 'incoming', null)
    )
    show(readySnapshot([], { incoming: requests }), undefined, 220)
    expect(button('Requests, 101 waiting').textContent).toBe('Requests99+')
  })
  it('keeps the quiet label and switches from the loaded empty state to Add a person', async () => {
    show()
    const trigger = button('Requests')
    expect(trigger.textContent).toBe('Requests')
    expect(trigger.querySelector('[data-people-requests-count]')).toBeNull()
    fireEvent.click(trigger)
    expect(await screen.findByText('No pending requests')).toBeTruthy()
    fireEvent.click(button('Add contact'))
    expect(await screen.findByRole('textbox')).toBeTruthy()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
  it('does not show empty while loading contacts', async () => {
    show({ kind: 'loading', connection: 'connecting' })
    fireEvent.click(button('Requests'))
    expect(await screen.findByText('Loading…')).toBeTruthy()
    expect(screen.queryByText('No pending requests')).toBeNull()
  })
  it('waits for the first nearby snapshot', async () => {
    show(readySnapshot([]), null)
    fireEvent.click(button('Requests'))
    expect(await screen.findByText('Loading…')).toBeTruthy()
    expect(screen.queryByText('No pending requests')).toBeNull()
  })
  it('shows a disconnected status instead of an empty claim', async () => {
    show(readySnapshot([], { connection: 'disconnected' }))
    fireEvent.click(button('Requests'))
    const panel = await screen.findByRole('dialog', { name: 'Requests' })
    expect(within(panel).getByText(/may be out of date/)).toBeTruthy()
    expect(within(panel).queryByText('No pending requests')).toBeNull()
  })
  it('shows sent requests without a waiting badge or decision buttons', async () => {
    show(readySnapshot([], { outgoing: [outgoing] }))
    fireEvent.click(button('Requests'))
    expect(await screen.findByText('Sent')).toBeTruthy()
    expect(screen.getByText('Pending')).toBeTruthy()
    expect(screen.queryByText('No pending requests')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
  })
  it.each([
    ['Accept', 'accept'],
    ['Decline', 'reject']
  ])('locks both actions during %s and allows retry after failure', async (label, answer) => {
    const { people } = show(readySnapshot([], { incoming: [incoming] }))
    const attempt = Promise.withResolvers<void>()
    const handle = vi.spyOn(people, 'answerRequest').mockReturnValueOnce(attempt.promise)
    fireEvent.click(button('Requests, 1 waiting'))
    fireEvent.click(await screen.findByRole('button', { name: label }))
    expect(handle).toHaveBeenCalledWith(incoming.id, answer)
    expect(button('Accept').hasAttribute('disabled')).toBe(true)
    expect(button('Decline').hasAttribute('disabled')).toBe(true)
    expect(button(label).querySelector('svg')).toBeTruthy()
    await act(async () => attempt.reject(new Error('Try again')))
    expect((await screen.findByRole('alert')).textContent).toBe('Try again')
    expect(button(label).hasAttribute('disabled')).toBe(false)
    fireEvent.click(button(label))
    expect(handle).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('No pending requests')).toBeTruthy()
  })
  it('counts only incoming comparisons and requires Review before matching a nearby code', async () => {
    const { decide } = show(
      readySnapshot([], { incoming: [incoming] }),
      nearbyViewOf(
        nearbySnapshot({
          requests: [lane(MAYA, 'incoming'), lane(THEO, 'outgoing', 'waiting-peer')]
        })
      )
    )
    fireEvent.click(button('Requests, 2 waiting'))
    expect(await screen.findByRole('button', { name: 'View, Theo Rivera' })).toBeTruthy()
    fireEvent.click(button('Review, Maya Chen'))
    expect(await screen.findByText('742 913')).toBeTruthy()
    expect(decide).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
    fireEvent.click(button('Back'))
    expect(button('Review, Maya Chen')).toBe(document.activeElement)
  })
})
