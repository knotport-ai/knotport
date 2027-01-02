import { useEffect, useRef, useState } from 'react'
import { Inbox, UserPlus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useNow } from '@/lib/window-activity/use-now'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { isOpenNearbyStatus } from '../../../../shared/conversations/nearby-people'
import { NearbyLanePanel } from './nearby/NearbyLanePanel'
import { LocalNetworkCaption } from './nearby/NearbySection'
import type { NearbyLaneView } from './nearby/nearby-view-model'
import type { Nearby } from './nearby/use-nearby'
import { PeopleUnreachableLine } from './PeopleUnreachableLine'
import { FriendRequestActions } from './FriendRequestActions'
import { PersonAvatar } from './PersonAvatar'
import type { WantedPeopleRequests } from './people-requests-opening'
import type { ContactRequestView, PersonId, PersonView } from './people-view-model'
import type { People } from './use-people'

const NO_LANES: readonly NearbyLaneView[] = []

/** Requests waiting on you, then the ones you sent, each with the person's face, name and note.
 *  Nearby requests come first and open their code comparison in place. */
export function PeopleRequestsPanel({
  people,
  incoming,
  outgoing,
  nearby = null,
  wanted = null,
  onClose,
  onAdd
}: {
  people: People
  incoming: readonly ContactRequestView[]
  outgoing: readonly ContactRequestView[]
  nearby?: Nearby | null
  /** Focuses this person's Nearby request, once it is there. */
  wanted?: WantedPeopleRequests | null
  onClose?: () => void
  onAdd?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [reviewing, setReviewing] = useState<PersonView | null>(null)
  // Back from a review: focus that person's row again, else the panel.
  const [returnTo, setReturnTo] = useState<PersonView | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (returnTo && !reviewing) {
      focusNearbyRequest(listRef.current, returnTo.id)
    }
  }, [returnTo, reviewing])
  const open = nearby?.view?.lanes.filter((lane) => isOpenNearbyStatus(lane.status)) ?? NO_LANES
  const lanes = [
    ...open.filter((lane) => lane.direction === 'incoming'),
    ...open.filter((lane) => lane.direction === 'outgoing')
  ]
  const wantedPerson = wanted ? onlyNearbyPersonOf(lanes, wanted.name) : null
  useEffect(() => {
    if (wanted) {
      focusNearbyRequest(listRef.current, wantedPerson)
    }
  }, [wanted, wantedPerson])
  if (nearby && reviewing) {
    const accountId = people.snapshot.kind === 'ready' ? people.snapshot.accountId : null
    return (
      <NearbyLanePanel
        nearby={nearby}
        person={reviewing}
        onBack={() => {
          setReturnTo(reviewing)
          setReviewing(null)
        }}
        onMessage={
          accountId
            ? () => {
                useAppStore.getState().openContactChat({ accountId, personId: reviewing.id })
                onClose?.()
              }
            : undefined
        }
      />
    )
  }
  const { snapshot } = people
  const offline = snapshot.kind !== 'off' && snapshot.connection === 'disconnected'
  const loading = snapshot.kind !== 'ready' || nearby?.view === null
  const empty = !loading && !offline && incoming.length + outgoing.length + lanes.length === 0
  return (
    <div ref={listRef} tabIndex={-1} className="flex max-h-[min(28rem,70vh)] flex-col outline-none">
      <div className="flex shrink-0 items-center justify-between px-3.5 pt-3">
        <h2 className="text-[13px] font-semibold">{t('people.requests.title', 'Requests')}</h2>
        {onClose ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={t('common.close', 'Close')}
            onClick={onClose}
          >
            <X className="size-3.5" />
          </Button>
        ) : null}
      </div>
      <div className="scrollbar-sleek min-h-0 overflow-y-auto px-3.5 pb-4">
        {offline ? (
          <PeopleUnreachableLine loading={snapshot.kind === 'loading'} />
        ) : loading ? (
          <p role="status" className="pt-3 text-xs text-muted-foreground">
            {t('common.loading', 'Loading…')}
          </p>
        ) : null}
        {empty ? (
          <div className="flex flex-col items-center px-[9px] pt-[7px] pb-1.5 text-center">
            <span className="mb-2.5 flex size-10 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
              <Inbox className="size-5" strokeWidth={1.65} />
            </span>
            <p className="text-[13px] font-semibold">
              {t('people.requests.emptyTitle', 'No pending requests')}
            </p>
            <p className="mt-[5px] mb-3.5 max-w-[213px] text-xs leading-[18px] text-muted-foreground">
              {t(
                'people.requests.emptyHint',
                'Friend requests and nearby connections will appear here.'
              )}
            </p>
            {onAdd ? (
              <Button type="button" size="toolbar" onClick={onAdd}>
                <UserPlus className="size-3.5" />
                {t('people.requests.addContact', 'Add contact')}
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-[17px] pt-3 empty:hidden">
            {lanes.map((lane) => (
              <NearbyRequestRow
                key={lane.id}
                lane={lane}
                onOpen={() => setReviewing(lane.person)}
              />
            ))}
            {incoming.map((request) => (
              <RequestRow key={request.id} request={request} people={people} />
            ))}
            {outgoing.length > 0 ? (
              <h3 className="text-xs font-semibold text-muted-foreground">
                {t('people.requests.sent', 'Sent')}
              </h3>
            ) : null}
            {outgoing.map((request) => (
              <RequestRow key={request.id} request={request} people={people} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** Null when the one request meant cannot be told from the others. */
function onlyNearbyPersonOf(
  lanes: readonly NearbyLaneView[],
  name: string | null
): PersonId | null {
  // Nearby carries no Knotport ID, only the name the account goes by.
  const named = lanes.filter((lane) => lane.person.name === name)
  return named.length === 1 ? (named[0]?.person.id ?? null) : null
}

function focusNearbyRequest(list: HTMLElement | null, person: PersonId | null): void {
  const row = person
    ? list?.querySelector<HTMLElement>(`[data-nearby-person="${person}"] button`)
    : null
  ;(row ?? list)?.focus()
}

function NearbyRequestRow({
  lane,
  onOpen
}: {
  lane: NearbyLaneView
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { person } = lane
  const review = lane.direction === 'incoming' && lane.status === 'compare'
  const label = review ? t('people.nearby.review', 'Review') : t('people.nearby.view', 'View')
  const detail =
    lane.status === 'waiting-connection'
      ? t('people.nearby.waitingConnection', 'Waiting for a connection to finish')
      : lane.status === 'waiting-peer'
        ? t('people.nearby.waitingFor', 'Waiting for {{name}}', { name: person.name })
        : review
          ? t('people.nearby.wantsToAdd', '{{name}} wants to add you as a contact.', {
              name: person.name
            })
          : null
  return (
    <div
      data-nearby-request={lane.id}
      data-nearby-person={person.id}
      className="rounded-md px-1.5 py-1.5"
    >
      <div className="flex min-w-0 items-center gap-2">
        <PersonAvatar face={person.face} name={person.name} className="size-8 text-sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] leading-4 font-medium">{person.name}</p>
          <LocalNetworkCaption t={t} />
        </div>
        <Button
          type="button"
          size="xs"
          variant="secondary"
          aria-label={`${label}, ${person.name}`}
          onClick={onOpen}
        >
          {label}
        </Button>
      </div>
      {detail ? (
        <p className="mt-1 pl-10 text-xs leading-4 text-foreground/80" aria-live="polite">
          {detail}
        </p>
      ) : null}
    </div>
  )
}

function RequestRow({
  request,
  people
}: {
  request: ContactRequestView
  people: People
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const now = useNow(60_000)
  const { person, note } = request
  const outgoing = request.direction === 'outgoing'
  const context = person.handle
    ? t('activityInbox.friendRequestContextHandle', 'Friend request · {{handle}}', {
        handle: person.handle
      })
    : t('activityInbox.friendRequestContext', 'Friend request')
  return (
    <div data-person-request={request.id} className="flex items-start gap-2.5">
      <PersonAvatar face={person.face} name={person.name} className="size-8 text-sm" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1">
          <p className="min-w-0 truncate text-[13px] leading-4 font-semibold" title={person.name}>
            {person.name}
          </p>
          {outgoing ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t('people.add.pending', 'Pending')}
            </span>
          ) : request.sentAt > 0 ? (
            <time className="shrink-0 text-2xs text-muted-foreground">
              {formatUiShortTimeAgo(request.sentAt, locale, now)}
            </time>
          ) : null}
        </div>
        <p className="text-xs break-words text-muted-foreground">
          {outgoing
            ? (person.handle ?? t('people.requests.awaiting', 'Awaiting approval'))
            : context}
        </p>
        {note ? (
          <p className="mt-1 line-clamp-3 text-xs leading-[17px] break-words">{note}</p>
        ) : null}
        {outgoing ? null : (
          <div className="mt-2">
            <FriendRequestActions people={people} request={request} />
          </div>
        )}
      </div>
    </div>
  )
}
