import { useEffect, useId, useRef } from 'react'
import { CheckCircle2, ChevronLeft, CloudOff, Loader2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NearbyDecision } from '../../../../../shared/conversations/nearby-people'
import { isOpenNearbyStatus } from '../../../../../shared/conversations/nearby-people'
import { PersonAvatar } from '../PersonAvatar'
import type { PersonView } from '../people-view-model'
import { LocalNetworkCaption } from './NearbySection'
import {
  formatNearbyCode,
  laneForPerson,
  type NearbyLaneView,
  type NearbyRowView
} from './nearby-view-model'
import { outcomeCopy } from './nearby-outcome-copy'
import type { Nearby } from './use-nearby'

/** One nearby pairing with a person, from the request being set up to how it ended: both sides
 *  compare the same code and confirm, or either declines, cancels or reports a mismatch. */
export function NearbyLanePanel({
  nearby,
  person,
  row,
  onBack,
  onMessage
}: {
  nearby: Nearby
  person: PersonView
  /** Their row while they are still visible, for trying a failed request again. */
  row?: NearbyRowView
  onBack: () => void
  /** Opens your chat with them once you are contacts. */
  onMessage?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const titleId = useId()
  const live = laneForPerson(nearby.view, person.id)
  // A terminal lane leaves main's snapshot after 30 seconds; keep showing how it ended.
  const seen = useRef<NearbyLaneView | undefined>(undefined)
  if (live) {
    seen.current = live
  }
  const lane = live ?? seen.current
  const request = nearby.activity.requests.get(person.id)
  // A new request outranks how an earlier one with them ended.
  const screen =
    lane && isOpenNearbyStatus(lane.status)
      ? lane.status
      : request?.kind === 'pending'
        ? 'connecting'
        : request?.kind === 'failed'
          ? 'request-failed'
          : lane
            ? 'ended'
            : 'closed'
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [screen])

  const incoming =
    lane?.direction === 'incoming' && screen !== 'connecting' && screen !== 'request-failed'
  const title =
    screen === 'ended' && lane
      ? outcomeCopy(lane, t).title
      : screen === 'closed'
        ? t('people.nearby.outcome.closedTitle', 'Request closed')
        : incoming
          ? t('people.nearby.incomingTitle', 'Incoming nearby request')
          : t('people.nearby.compareTitle', 'Check the matching code')

  return (
    <section aria-labelledby={titleId} data-nearby-lane={lane?.id ?? ''} className="p-3">
      <div className="-ml-1 flex min-w-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('people.nearby.back', 'Back')}
          onClick={onBack}
        >
          <ChevronLeft className="size-3.5" />
        </Button>
        <h2
          ref={headingRef}
          id={titleId}
          tabIndex={-1}
          className="min-w-0 truncate text-[13px] font-semibold outline-none"
        >
          {title}
        </h2>
      </div>
      <PersonCard person={person} t={t} />
      {screen === 'ended' && lane ? (
        <Outcome lane={lane} onDone={onBack} onMessage={onMessage} t={t} />
      ) : screen === 'closed' ? (
        <Closing
          detail={t(
            'people.nearby.outcome.closedDetail',
            'You can start a new request from Add a person.'
          )}
          onDone={onBack}
          t={t}
        />
      ) : screen === 'connecting' ? (
        <Connecting person={person} onBack={onBack} t={t} />
      ) : screen === 'request-failed' ? (
        <RequestFailed
          message={request?.kind === 'failed' ? request.message : ''}
          onRetry={row ? () => void nearby.actions.request(row) : undefined}
          onBack={onBack}
          t={t}
        />
      ) : lane ? (
        <Compare lane={lane} nearby={nearby} t={t} />
      ) : null}
    </section>
  )
}

function PersonCard({ person, t }: { person: PersonView; t: Translate }): React.JSX.Element {
  return (
    <div className="mt-2 flex min-w-0 items-center gap-2 rounded-md bg-accent/60 px-2 py-1.5">
      <PersonAvatar face={person.face} name={person.name} className="size-8 text-sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] leading-4 font-medium">{person.name}</p>
        <LocalNetworkCaption t={t} />
      </div>
    </div>
  )
}

function Compare({
  lane,
  nearby,
  t
}: {
  lane: NearbyLaneView
  nearby: Nearby
  t: Translate
}): React.JSX.Element {
  const name = lane.person.name
  const incoming = lane.direction === 'incoming'
  const decision = nearby.activity.decisions.get(lane.id)
  const deciding = decision?.state.kind === 'pending' ? decision.decision : null
  const failed = decision?.state.kind === 'failed' ? decision.state.message : null
  const decide = (choice: NearbyDecision) => () => nearby.actions.decide(lane, choice)

  if (lane.status === 'waiting-connection') {
    return (
      <div
        className="mt-2.5 flex items-start gap-2 rounded-md border border-border/70 px-2.5 py-2"
        role="status"
      >
        <CloudOff className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <p className="text-[13px] leading-4 font-medium">
            {t('people.nearby.waitingConnection', 'Waiting for a connection to finish')}
          </p>
          <p className="mt-0.5 text-xs leading-4 text-muted-foreground">
            {t(
              'people.nearby.waitingConnectionDetail',
              'You both confirmed. Keep Knotport open and it will finish adding {{name}} when it can reach the service.',
              { name }
            )}
          </p>
        </div>
      </div>
    )
  }

  const waiting = lane.status === 'waiting-peer'
  return (
    <>
      <div className="mt-2.5 rounded-md border border-border/70 px-2.5 py-2">
        <p className="text-xs leading-4 font-semibold text-muted-foreground">
          {t('people.nearby.codeLabel', 'Matching code')}
        </p>
        <output
          aria-label={t('people.nearby.codeSpoken', 'Matching code {{digits}}', {
            digits: lane.code.split('').join(' ')
          })}
          className="mt-1 block font-mono text-[22px] leading-7 font-semibold tracking-[0.12em] tabular-nums"
        >
          {formatNearbyCode(lane.code)}
        </output>
        <p className="mt-1 text-xs leading-4 text-muted-foreground">
          {waiting
            ? t('people.nearby.keepOpen', 'Keep this window open until {{name}} confirms.', {
                name
              })
            : t(
                'people.nearby.compareHint',
                'Compare this code with the one on the other person’s screen.'
              )}
        </p>
      </div>
      <p className="mt-2 text-xs leading-4 text-muted-foreground">
        {waiting
          ? t('people.nearby.recorded', 'Your confirmation is recorded.')
          : t('people.nearby.bothConfirm', 'You’ll become contacts after both of you confirm.')}
      </p>
      {waiting ? (
        <p
          className="mt-2.5 flex items-center justify-end gap-1.5 text-xs leading-4 text-muted-foreground"
          role="status"
        >
          <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          {t('people.nearby.waitingFor', 'Waiting for {{name}}', { name })}
        </p>
      ) : (
        <div className="mt-2.5 flex items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="-ml-1.5"
            disabled={deciding !== null}
            onClick={decide(incoming ? 'decline' : 'cancel')}
          >
            {deciding === 'decline' || deciding === 'cancel' ? (
              <Loader2 className="animate-spin" />
            ) : null}
            {incoming ? t('people.nearby.decline', 'Decline') : t('people.nearby.cancel', 'Cancel')}
          </Button>
          <span className="flex-1" />
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={deciding !== null}
            onClick={decide('mismatch')}
          >
            {deciding === 'mismatch' ? <Loader2 className="animate-spin" /> : null}
            {t('people.nearby.mismatch', 'Codes don’t match')}
          </Button>
          <Button type="button" size="xs" disabled={deciding !== null} onClick={decide('match')}>
            {deciding === 'match' ? <Loader2 className="animate-spin" /> : null}
            {t('people.nearby.match', 'Codes match')}
          </Button>
        </div>
      )}
      <p
        aria-live="polite"
        className={failed ? 'mt-2 text-xs leading-4 text-destructive' : 'sr-only'}
      >
        {failed}
      </p>
    </>
  )
}

function Connecting({
  person,
  onBack,
  t
}: {
  person: PersonView
  onBack: () => void
  t: Translate
}): React.JSX.Element {
  return (
    <>
      <div
        className="mt-2.5 flex items-center gap-2 rounded-md border border-border/70 px-2.5 py-3 text-xs leading-4 text-muted-foreground"
        role="status"
      >
        <Loader2
          className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
          aria-hidden
        />
        {t('people.nearby.connecting', 'Connecting to {{name}}…', { name: person.name })}
      </div>
      <div className="mt-2.5 flex">
        <Button type="button" size="xs" variant="ghost" className="-ml-1.5" onClick={onBack}>
          {t('people.nearby.cancel', 'Cancel')}
        </Button>
      </div>
    </>
  )
}

function RequestFailed({
  message,
  onRetry,
  onBack,
  t
}: {
  message: string
  onRetry?: () => void
  onBack: () => void
  t: Translate
}): React.JSX.Element {
  return (
    <>
      <p className="mt-2.5 text-xs leading-4 text-destructive" role="alert">
        {message}
      </p>
      <div className="mt-2.5 flex items-center justify-end gap-1">
        <Button type="button" size="xs" variant="ghost" onClick={onBack}>
          {t('people.nearby.back', 'Back')}
        </Button>
        {onRetry ? (
          <Button type="button" size="xs" variant="secondary" onClick={onRetry}>
            {t('people.nearby.retry', 'Try again')}
          </Button>
        ) : null}
      </div>
    </>
  )
}

function Outcome({
  lane,
  onDone,
  onMessage,
  t
}: {
  lane: NearbyLaneView
  onDone: () => void
  onMessage?: () => void
  t: Translate
}): React.JSX.Element {
  const { detail, tone } = outcomeCopy(lane, t)
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'warning' ? ShieldAlert : null
  return (
    <>
      <p
        className="mt-2.5 flex items-start gap-1.5 text-xs leading-4 text-muted-foreground"
        role="status"
      >
        {Icon ? (
          <Icon
            aria-hidden
            className={cn(
              'mt-px size-3.5 shrink-0',
              tone === 'success' ? 'text-status-success' : 'text-status-warning'
            )}
          />
        ) : null}
        {detail}
      </p>
      <div className="mt-2.5 flex items-center justify-end gap-1">
        {lane.status === 'accepted' && onMessage ? (
          <Button type="button" size="xs" variant="ghost" onClick={onMessage}>
            {t('people.nearby.message', 'Message')}
          </Button>
        ) : null}
        <Button type="button" size="xs" variant="secondary" onClick={onDone}>
          {t('people.nearby.done', 'Done')}
        </Button>
      </div>
    </>
  )
}

function Closing({
  detail,
  onDone,
  t
}: {
  detail: string
  onDone: () => void
  t: Translate
}): React.JSX.Element {
  return (
    <>
      <p className="mt-2.5 text-xs leading-4 text-muted-foreground" role="status">
        {detail}
      </p>
      <div className="mt-2.5 flex justify-end">
        <Button type="button" size="xs" variant="secondary" onClick={onDone}>
          {t('people.nearby.done', 'Done')}
        </Button>
      </div>
    </>
  )
}
