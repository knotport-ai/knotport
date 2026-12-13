import { useEffect, useId, useMemo, useRef } from 'react'
import { Loader2, Wifi } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { isOpenNearbyStatus } from '../../../../../shared/conversations/nearby-people'
import { PersonAvatar } from '../PersonAvatar'
import type { PersonId } from '../people-view-model'
import {
  laneForPerson,
  remainingParts,
  type NearbyRowView,
  type NearbyView
} from './nearby-view-model'
import type { Nearby } from './use-nearby'

const IS_MAC = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')

/** The Nearby half of Add a person: the five-minute visibility switch and who it finds. */
export function NearbySection({
  nearby,
  contacts,
  devicePendingReview = false,
  focusPerson,
  onOpenLane
}: {
  nearby: Nearby
  /** Your contacts: a row for one of them says so instead of offering a request. */
  contacts: readonly { id: PersonId }[]
  devicePendingReview?: boolean
  /** Back from a comparison: focus this person's row instead of the search field. */
  focusPerson?: PersonId | null
  onOpenLane: (row: NearbyRowView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const labelId = useId()
  const hintId = useId()
  const { view, activity, actions } = nearby
  const state = view?.state ?? 'off'
  const saving = activity.visibility?.state.kind === 'pending' ? activity.visibility : null
  const checked = saving ? saving.on : state === 'visible' || state === 'starting'
  const pending =
    state === 'starting' || (saving?.on ?? false) ? 'turning-on' : saving ? 'saving' : undefined
  const failed =
    activity.visibility?.state.kind === 'failed' ? activity.visibility.state.message : null
  const turnedOff = useRef(false)
  const ended = useWindowEnded(view?.state, turnedOff)
  const rows = state === 'visible' ? (view?.rows ?? []) : []
  const contactIds = useMemo(() => new Set(contacts.map((contact) => contact.id)), [contacts])
  const listRef = useRef<HTMLUListElement>(null)
  const switchRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (focusPerson === undefined) {
      return
    }
    const row = focusPerson
      ? listRef.current?.querySelector<HTMLButtonElement>(
          `[data-nearby-row="${focusPerson}"] button`
        )
      : null
    ;(row ?? switchRef.current)?.focus()
  }, [focusPerson])

  return (
    <section aria-labelledby={`${labelId}-title`} className="mt-3 border-t border-border/60 pt-2.5">
      <h3 id={`${labelId}-title`} className="text-xs font-semibold text-muted-foreground">
        {t('people.nearby.title', 'Nearby')}
      </h3>
      <div className="mt-1.5 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p id={labelId} className="text-[13px] leading-4 font-medium">
            {t('people.nearby.visible', 'Visible on this network')}
          </p>
          <VisibilityHint
            id={hintId}
            view={view}
            failed={failed}
            ended={ended}
            devicePendingReview={devicePendingReview}
            t={t}
          />
        </div>
        <Switch
          ref={switchRef}
          checked={checked}
          pending={pending}
          disabled={devicePendingReview}
          aria-labelledby={labelId}
          aria-describedby={hintId}
          className="mt-0.5"
          onCheckedChange={(on) => {
            if (!pending) {
              turnedOff.current = !on
              actions.setVisible(on)
            }
          }}
        />
      </div>
      {state === 'visible' ? (
        rows.length > 0 ? (
          <ul
            ref={listRef}
            aria-label={t('people.nearby.listLabel', 'People nearby')}
            className="scrollbar-sleek -mx-1.5 mt-2 max-h-56 overflow-y-auto"
            onKeyDown={moveBetweenRows}
          >
            {rows.map((row) => (
              <NearbyPersonRow
                key={row.id}
                row={row}
                contact={contactIds.has(row.person.id)}
                nearby={nearby}
                onOpenLane={onOpenLane}
                t={t}
              />
            ))}
          </ul>
        ) : (
          <p
            className="mt-2 flex items-start gap-1.5 text-xs leading-4 text-muted-foreground"
            role="status"
          >
            <Loader2
              className="mt-px size-3 shrink-0 animate-spin motion-reduce:animate-none"
              aria-hidden
            />
            {t(
              'people.nearby.empty',
              'Looking on this network. Ask the other person to open Add a person and turn on visibility.'
            )}
          </p>
        )
      ) : null}
    </section>
  )
}

/** The window running out on its own, not the switch being turned off, earns a word. */
function useWindowEnded(
  state: NearbyView['state'] | undefined,
  turnedOff: React.RefObject<boolean>
): boolean {
  const previous = useRef(state)
  const ended = useRef(false)
  if (previous.current !== state) {
    ended.current = previous.current === 'visible' && state === 'off' && !turnedOff.current
    previous.current = state
  }
  return ended.current
}

function VisibilityHint({
  id,
  view,
  failed,
  ended,
  devicePendingReview,
  t
}: {
  id: string
  view: NearbyView | null
  failed: string | null
  ended: boolean
  devicePendingReview: boolean
  t: Translate
}): React.JSX.Element {
  const state = view?.state ?? 'off'
  const now = useNow(1000, state === 'visible')
  const hint = 'mt-0.5 text-xs leading-4'
  if (devicePendingReview) {
    return (
      <p id={id} className={`${hint} text-muted-foreground`}>
        {t('people.nearby.confirmDevice', 'Confirm this device to find people nearby.')}
      </p>
    )
  }
  if (failed) {
    return (
      <p id={id} className={`${hint} text-destructive`} role="alert">
        {failed}
      </p>
    )
  }
  if (state === 'denied') {
    return (
      <p id={id} className={`${hint} text-destructive`} role="alert">
        {IS_MAC
          ? t(
              'people.nearby.deniedMac',
              'Allow Knotport in System Settings > Privacy & Security > Local Network.'
            )
          : t(
              'people.nearby.deniedFirewall',
              'Allow Knotport through your firewall to find nearby people.'
            )}
      </p>
    )
  }
  if (state === 'unavailable') {
    return (
      <p id={id} className={`${hint} text-muted-foreground`}>
        {t('people.nearby.unavailable', 'Nearby isn’t available on this network.')}
      </p>
    )
  }
  if (state === 'starting') {
    return (
      <p id={id} className={`${hint} text-muted-foreground`}>
        {t('people.nearby.starting', 'Turning on…')}
      </p>
    )
  }
  if (state === 'visible' && view?.endsAt) {
    const { minutes, seconds } = remainingParts(view.endsAt, now)
    return (
      <p id={id} className={`${hint} text-muted-foreground tabular-nums`}>
        {minutes === 0
          ? t('people.nearby.endsInSeconds', 'Local visibility ends in {{seconds}} sec.', {
              seconds
            })
          : seconds === 0
            ? t('people.nearby.endsInMinutes', 'Local visibility ends in {{minutes}} min.', {
                minutes
              })
            : t(
                'people.nearby.endsIn',
                'Local visibility ends in {{minutes}} min {{seconds}} sec.',
                { minutes, seconds }
              )}
      </p>
    )
  }
  return (
    <p id={id} className={`${hint} text-muted-foreground`}>
      {ended
        ? t('people.nearby.ended', 'Visibility ended. Turn it on again to keep looking.')
        : t('people.nearby.off', 'Turn on for five minutes to find people on your local network.')}
    </p>
  )
}

function NearbyPersonRow({
  row,
  contact,
  nearby,
  onOpenLane,
  t
}: {
  row: NearbyRowView
  contact: boolean
  nearby: Nearby
  onOpenLane: (row: NearbyRowView) => void
  t: Translate
}): React.JSX.Element {
  const { person } = row
  const lane = laneForPerson(nearby.view, person.id)
  const open = lane && isOpenNearbyStatus(lane.status) ? lane : null
  const connecting = nearby.activity.requests.get(person.id)?.kind === 'pending'
  const label = open
    ? open.direction === 'incoming' && open.status === 'compare'
      ? t('people.nearby.review', 'Review')
      : t('people.nearby.view', 'View')
    : t('people.nearby.request', 'Request')
  return (
    <li
      data-nearby-row={person.id}
      className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1.5 hover:bg-accent/60"
    >
      <PersonAvatar face={person.face} name={person.name} className="size-8 text-sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] leading-4 font-medium">{person.name}</p>
        <LocalNetworkCaption t={t} />
      </div>
      {contact && !open ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          {t('people.add.contact', 'Already a contact')}
        </span>
      ) : (
        <Button
          type="button"
          size="xs"
          variant="secondary"
          disabled={connecting}
          aria-label={`${label}, ${person.name}`}
          onClick={() => onOpenLane(row)}
        >
          {connecting ? <Loader2 className="animate-spin" /> : null}
          {label}
        </Button>
      )}
    </li>
  )
}

export function LocalNetworkCaption({ t }: { t: Translate }): React.JSX.Element {
  return (
    <p className="flex min-w-0 items-center gap-1 text-xs leading-4 text-muted-foreground">
      <Wifi className="size-3 shrink-0" aria-hidden />
      <span className="truncate">{t('people.nearby.localNetwork', 'Local network')}</span>
    </p>
  )
}

/** Up and Down step between the rows' buttons; Home and End jump to either end. */
function moveBetweenRows(event: React.KeyboardEvent<HTMLUListElement>): void {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
  if (!keys.includes(event.key)) {
    return
  }
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('li button')]
  const focused = document.activeElement
  const at = focused instanceof HTMLButtonElement ? buttons.indexOf(focused) : -1
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : Math.min(buttons.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))
  if (buttons[next]) {
    event.preventDefault()
    buttons[next].focus()
  }
}
