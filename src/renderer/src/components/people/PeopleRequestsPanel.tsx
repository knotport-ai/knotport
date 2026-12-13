import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { isOpenNearbyStatus } from '../../../../shared/conversations/nearby-people'
import { NearbyLanePanel } from './nearby/NearbyLanePanel'
import { LocalNetworkCaption } from './nearby/NearbySection'
import type { NearbyLaneView } from './nearby/nearby-view-model'
import type { Nearby } from './nearby/use-nearby'
import { PersonAvatar } from './PersonAvatar'
import type { ContactRequestView, PersonView } from './people-view-model'
import type { People } from './use-people'

const NO_LANES: readonly NearbyLaneView[] = []

/** Requests waiting on you, then the ones you sent, each with the person's face, name and note.
 *  Nearby requests come first and open their code comparison in place. */
export function PeopleRequestsPanel({
  people,
  incoming,
  outgoing,
  nearby = null,
  onClose
}: {
  people: People
  incoming: readonly ContactRequestView[]
  outgoing: readonly ContactRequestView[]
  nearby?: Nearby | null
  onClose?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [reviewing, setReviewing] = useState<PersonView | null>(null)
  // Back from a review: focus that person's row again, else the panel.
  const [returnTo, setReturnTo] = useState<PersonView | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (returnTo && !reviewing) {
      const row = listRef.current?.querySelector<HTMLButtonElement>(
        `[data-nearby-person="${returnTo.id}"] button`
      )
      ;(row ?? listRef.current)?.focus()
    }
  }, [returnTo, reviewing])
  const open = nearby?.view?.lanes.filter((lane) => isOpenNearbyStatus(lane.status)) ?? NO_LANES
  const lanes = [
    ...open.filter((lane) => lane.direction === 'incoming'),
    ...open.filter((lane) => lane.direction === 'outgoing')
  ]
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
  return (
    <div ref={listRef} tabIndex={-1} className="flex max-h-[min(28rem,70vh)] flex-col outline-none">
      <p className="shrink-0 px-3 pt-3 pb-1.5 text-[13px] font-semibold">
        {t('people.requests.title', 'Requests')}
      </p>
      {incoming.length + outgoing.length + lanes.length === 0 ? (
        <p className="px-3 pb-3 text-xs text-muted-foreground">
          {t('people.requests.none', 'No requests.')}
        </p>
      ) : (
        <div className="scrollbar-sleek min-h-0 overflow-y-auto px-1.5 pb-1.5">
          {lanes.map((lane) => (
            <NearbyRequestRow key={lane.id} lane={lane} onOpen={() => setReviewing(lane.person)} />
          ))}
          {incoming.map((request) => (
            <RequestRow key={request.id} request={request} people={people} />
          ))}
          {outgoing.map((request) => (
            <RequestRow key={request.id} request={request} people={people} />
          ))}
        </div>
      )}
    </div>
  )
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
  const { person, note } = request
  const outgoing = request.direction === 'outgoing'
  const activity = people.activity.requests.get(request.id)
  const pending = activity?.state.kind === 'pending' ? activity.answer : null
  const failed = activity?.state.kind === 'failed' ? activity.state.message : null
  const summary =
    pending === 'accept'
      ? t('people.requests.accepting', 'Accepting…')
      : pending === 'reject'
        ? t('people.requests.rejecting', 'Rejecting…')
        : (person.handle ??
          (outgoing
            ? t('people.requests.awaiting', 'Awaiting approval')
            : t('people.requests.wantsToConnect', 'Wants to connect')))
  return (
    <div
      data-person-request={request.id}
      className="flex items-start gap-2 rounded-md px-1.5 py-1.5"
    >
      <PersonAvatar face={person.face} name={person.name} className="mt-0.5 size-8 text-sm" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] leading-4 font-medium">{person.name}</p>
            <p className="truncate text-xs leading-4 text-muted-foreground" aria-live="polite">
              {summary}
            </p>
          </div>
          {outgoing ? (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t('people.add.pending', 'Pending')}
            </span>
          ) : (
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={pending !== null}
                onClick={() => people.actions.answer(request, 'reject')}
              >
                {pending === 'reject' ? <Loader2 className="animate-spin" /> : null}
                {t('people.requests.reject', 'Reject')}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={pending !== null}
                onClick={() => people.actions.answer(request, 'accept')}
              >
                {pending === 'accept' ? <Loader2 className="animate-spin" /> : null}
                {t('people.requests.accept', 'Accept')}
              </Button>
            </div>
          )}
        </div>
        {note ? (
          <p className="mt-1 line-clamp-3 text-xs leading-4 break-words text-foreground/80">
            {note}
          </p>
        ) : null}
        {failed ? <p className="mt-1 text-xs leading-4 text-destructive">{failed}</p> : null}
      </div>
    </div>
  )
}
