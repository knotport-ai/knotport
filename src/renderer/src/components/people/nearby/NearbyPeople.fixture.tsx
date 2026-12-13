// Nearby in Add a person and Requests, on invented people and a simulated network: visibility off,
// turning on, counting down, denied and unavailable; each step of comparing codes on both sides; how
// a request ends; and the sidebar with its badge and popovers.
import { defineFixture } from '../../../component-fixtures/component-fixture'
import {
  FixturePeople,
  fixtureContacts,
  readySnapshot,
  THREE_WAITING
} from '../../../component-fixtures/fixture-people'
import { setup, SidebarFrame, STORE } from '../../../component-fixtures/fixture-people-sidebar'
import {
  FixtureNearby,
  lane,
  LONG,
  MAYA,
  nearbySnapshot,
  THEO,
  visibleSnapshot,
  type FixtureNearbyBehavior
} from '../../../component-fixtures/fixture-nearby'
import type { NearbySnapshot } from '../../../../../shared/conversations/nearby-people'
import { AddPersonPanel } from '../AddPersonPanel'
import { PeopleRequestsPanel } from '../PeopleRequestsPanel'
import type { PeopleSnapshot } from '../people-view-model'
import { usePeople } from '../use-people'
import { useNearby } from './use-nearby'

const CONTACTS = fixtureContacts(5)
const PEOPLE = readySnapshot(CONTACTS)
const PEOPLE_WAITING = readySnapshot(fixtureContacts(5), { incoming: THREE_WAITING.slice(0, 1) })

function Panel({ panel }: { panel: 'add' | 'requests' }): React.JSX.Element | null {
  const people = usePeople()
  const nearby = useNearby(null)
  if (panel === 'add') {
    return <AddPersonPanel people={people} nearby={nearby} />
  }
  return people.snapshot.kind === 'ready' ? (
    <PeopleRequestsPanel
      people={people}
      incoming={people.snapshot.incoming}
      outgoing={people.snapshot.outgoing}
      nearby={nearby}
    />
  ) : null
}

/** The panel inside the same Balanced glass surface the header popover draws. */
function panel(
  which: 'add' | 'requests',
  nearby: NearbySnapshot,
  behavior: FixtureNearbyBehavior = {},
  interact?: (frame: HTMLElement) => Promise<void>,
  people: PeopleSnapshot = PEOPLE
) {
  return defineFixture({
    width: 360,
    render: () => (
      <FixturePeople snapshot={people}>
        <FixtureNearby snapshot={nearby} behavior={behavior}>
          <div className="knotport-popover-glass w-80 overflow-hidden rounded-xl text-popover-foreground">
            <Panel panel={which} />
          </div>
        </FixtureNearby>
      </FixturePeople>
    ),
    interact
  })
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Clicks the first button whose label or text starts with `label`. */
async function press(frame: HTMLElement, label: string, wait = 700): Promise<void> {
  const root = frame.ownerDocument.body
  const button = [...root.querySelectorAll('button')].find(
    (each) =>
      each.getAttribute('aria-label')?.startsWith(label) || each.textContent?.trim() === label
  )
  if (!button) {
    throw new Error(`No button labelled ${label}`)
  }
  button.click()
  await pause(wait)
}

const ROWS = visibleSnapshot([MAYA, THEO])

// Add a person: visibility and who it finds.
export const addOff = panel('add', nearbySnapshot({ rows: ROWS.rows }))
export const addStarting = panel('add', nearbySnapshot({ state: 'starting' }))
export const addVisible = panel('add', ROWS)
export const addVisibleLongName = panel('add', visibleSnapshot([MAYA, LONG, THEO]))
export const addLooking = panel('add', visibleSnapshot([]))
/** Someone already in People shows up nearby: no request to send. */
export const addVisibleWithContact = panel(
  'add',
  visibleSnapshot([
    MAYA,
    {
      kind: 'person',
      id: CONTACTS[1]!.id,
      knotportId: null,
      name: CONTACTS[1]!.name,
      avatar: { source: 'generated', style: 'glass', seed: 'nearby-contact' }
    }
  ])
)
export const addDenied = panel('add', nearbySnapshot({ state: 'denied' }))
export const addUnavailable = panel('add', nearbySnapshot({ state: 'unavailable' }))
/** Turning the switch on: the rows main already holds appear with the countdown. */
export const addTurnedOn = panel('add', nearbySnapshot({ rows: ROWS.rows }), {}, async (frame) => {
  frame.querySelector<HTMLButtonElement>('[role="switch"]')?.click()
  await pause(900)
})
/** The five minutes ran out without anyone turning the switch off. */
export const addWindowEnded = panel('add', ROWS, { windowEndsAfterMs: 200 }, () => pause(600))
export const addDeviceNotConfirmed = panel(
  'add',
  nearbySnapshot(),
  {},
  undefined,
  PEOPLE.kind === 'ready' ? { ...PEOPLE, devicePendingReview: true } : PEOPLE
)
/** Down from the first row's Request moves to the second's. */
export const addKeyboard = panel('add', visibleSnapshot([MAYA, THEO, LONG]), {}, async (frame) => {
  const first = frame.querySelector<HTMLButtonElement>('[data-nearby-row] button')!
  first.focus()
  first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  await pause(200)
})

// Asking someone nearby, from the asker's side.
const request = (behavior: FixtureNearbyBehavior, then?: (frame: HTMLElement) => Promise<void>) =>
  panel('add', ROWS, behavior, async (frame) => {
    await press(frame, 'Request, Maya Chen')
    await then?.(frame)
  })

export const outgoingConnecting = request({ request: 'hang' })
export const outgoingCompare = request({})
export const outgoingWaiting = request({ peer: 'wait' }, (frame) => press(frame, 'Codes match'))
export const outgoingAccepted = request({ peer: 'match' }, (frame) =>
  press(frame, 'Codes match', 1400)
)
export const outgoingWaitingConnection = request({ peer: 'offline' }, (frame) =>
  press(frame, 'Codes match', 1400)
)
export const outgoingDeclinedByPeer = request({ peer: 'decline' }, (frame) =>
  press(frame, 'Codes match', 1400)
)
export const outgoingMismatch = request({}, (frame) => press(frame, 'Codes don’t match'))
export const outgoingCancelled = request({}, (frame) => press(frame, 'Cancel'))
export const outgoingExpired = request({ expireAfterMs: 400 }, () => pause(700))
export const outgoingGoneAway = request({ request: { ok: false, error: 'unavailable' } })
export const outgoingOffline = request({ request: { ok: false, error: 'offline' } })
export const outgoingDecideFailed = request({ decide: { ok: false, error: 'offline' } }, (frame) =>
  press(frame, 'Codes match')
)

// The person asked, in the Requests inbox beside an ordinary request.
const INBOX = nearbySnapshot({
  state: 'visible',
  requests: [lane(MAYA, 'incoming'), lane(THEO, 'outgoing', 'waiting-peer')]
})
const inbox = (behavior: FixtureNearbyBehavior, then?: (frame: HTMLElement) => Promise<void>) =>
  panel(
    'requests',
    INBOX,
    behavior,
    async (frame) => {
      await press(frame, 'Review, Maya Chen')
      await then?.(frame)
    },
    PEOPLE_WAITING
  )

export const requestsWithNearby = panel('requests', INBOX, {}, undefined, PEOPLE_WAITING)
export const incomingCompare = inbox({})
export const incomingWaiting = inbox({ peer: 'wait' }, (frame) => press(frame, 'Codes match'))
export const incomingAccepted = inbox({ peer: 'match' }, (frame) =>
  press(frame, 'Codes match', 1400)
)
export const incomingDeclined = inbox({}, (frame) => press(frame, 'Decline'))
export const incomingMismatch = inbox({}, (frame) => press(frame, 'Codes don’t match'))
export const incomingCancelledByPeer = inbox(
  { endFirstLane: { afterMs: 900, status: 'cancelled', endedBy: 'peer' } },
  () => pause(800)
)

// In the sidebar: the badge counts the nearby request, and each popover opens where the app puts it.
function sidebar(nearby: NearbySnapshot, open?: string, behavior: FixtureNearbyBehavior = {}) {
  return defineFixture({
    width: 300,
    store: { ...STORE, sidebarBotsHeight: 620 },
    setup,
    render: () => (
      <FixtureNearby snapshot={nearby} behavior={behavior}>
        <SidebarFrame snapshot={PEOPLE_WAITING} />
      </FixtureNearby>
    ),
    interact: open
      ? async (frame) => {
          await pause(600)
          frame.ownerDocument
            .querySelector<HTMLButtonElement>(`button[aria-label^="${open}"]`)
            ?.click()
          await pause(600)
        }
      : undefined
  })
}

export const sidebarBadge = sidebar(INBOX)
export const sidebarAddOpen = sidebar(ROWS, 'Add a person')
export const sidebarRequestsOpen = sidebar(INBOX, 'Requests')
