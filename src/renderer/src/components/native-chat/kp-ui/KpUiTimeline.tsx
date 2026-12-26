import { Collapse } from '@/components/ui/collapse'
import { cn } from '@/lib/class-names'
import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import {
  readKpUiTimeline,
  type KpUiTimelineData,
  type KpUiTrack
} from '../../../../../shared/kp-ui/figures/kp-ui-timeline'
import { useKpUiBlockScope, useKpUiPick } from './kp-ui-block-context'
import { kpUiTextWidth } from './kp-ui-canvas-space'
import { kpUiInk } from './kp-ui-paint'
import { KpUiStatusMark } from './KpUiStatusMark'

const SLIDE = 'transition-[left,width] duration-300 ease-out motion-reduce:transition-none'
/** About how wide the plan itself is, for deciding which side of a mark has room. */
const PLAN_WIDTH = 540

type Place = (value: number) => number

function TimelineAxis({
  ticks,
  today,
  place
}: {
  ticks: KpUiTimelineData['ticks']
  today: number | null
  place: Place
}): React.JSX.Element {
  const t = useTranslate()
  const now = today === null ? null : place(today)
  return (
    <>
      <div aria-hidden className="absolute inset-x-0 top-6 bottom-0">
        {ticks.map(({ at }) => (
          <span
            key={at}
            className="absolute inset-y-0 w-px bg-foreground/8"
            style={{ left: `${place(at)}%` }}
          />
        ))}
        {now === null ? null : (
          <span
            className="absolute inset-y-0 -ml-px w-0.5 rounded-full bg-theme-accent"
            style={{ left: `${now}%` }}
          />
        )}
      </div>
      <div className="relative h-6 text-2xs tabular-nums text-chat-foreground-faint">
        {ticks.map(({ at, label }) =>
          now !== null && Math.abs(place(at) - now) < 8 ? null : (
            <span
              key={at}
              className={cn(
                'absolute whitespace-nowrap',
                place(at) > 2 && (place(at) > 94 ? '-translate-x-full' : '-translate-x-1/2')
              )}
              style={{ left: `${place(at)}%` }}
            >
              {label}
            </span>
          )
        )}
        {now === null ? null : (
          <span
            className={cn(
              'absolute font-semibold whitespace-nowrap text-theme-accent-ink',
              now > 3 && '-translate-x-1/2'
            )}
            style={{ left: `${now}%` }}
          >
            {t('components.native-chat.visualBlock.today', 'Today')}
          </span>
        )}
      </div>
    </>
  )
}

function TrackBar({
  track,
  open,
  place
}: {
  track: KpUiTrack
  open: boolean
  place: Place
}): React.JSX.Element {
  const left = place(track.from)
  const right = place(track.to)
  return (
    <span className="relative h-6">
      <span
        className={cn('absolute inset-y-0 min-w-1.5 overflow-hidden rounded-lg', SLIDE)}
        style={{
          left: `${left}%`,
          width: `${right - left}%`,
          background: open ? 'var(--kp-wash-strong)' : kpUiInk(10)
        }}
      >
        <span
          className="absolute inset-y-0 left-0 transition-[width] duration-300 motion-reduce:transition-none"
          style={{
            width: `${track.done * 100}%`,
            background: open ? 'var(--color-theme-accent)' : kpUiInk(34)
          }}
        />
      </span>
      <span
        className={cn(
          'absolute top-0.5 ml-2 rounded-sm bg-chat-canvas px-0.5 text-2xs leading-5 whitespace-nowrap tabular-nums text-chat-foreground-faint',
          SLIDE
        )}
        style={{ left: `${right}%` }}
      >
        {track.end}
      </span>
    </span>
  )
}

function TrackItems({ items }: { items: KpUiTrack['items'] }): React.JSX.Element {
  return (
    <div className="relative my-1.5 flex flex-col gap-1.5 rounded-xl bg-(--kp-panel) px-3.5 py-2.5 text-xs @lg:ml-36">
      {items.map((item, index) => (
        // oxlint-disable-next-line react-doctor/no-array-index-as-key -- two steps may read the same; they hold no state.
        <span key={index} className="flex min-w-0 items-center gap-2.5">
          <KpUiStatusMark status={item.status} />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.text}</span>
          <span className="shrink-0 text-2xs tabular-nums text-chat-foreground-faint">
            {item.when}
          </span>
        </span>
      ))}
    </div>
  )
}

/** Milestones on as few lines as keep their names apart. */
function Milestones({
  milestones,
  place
}: {
  milestones: KpUiTimelineData['milestones']
  place: Place
}): React.JSX.Element | null {
  const ends: number[] = []
  const placed = milestones
    .toSorted((a, b) => a.at - b.at)
    .map((stone) => {
      const size = ((kpUiTextWidth(stone.label, 11) + 26) / PLAN_WIDTH) * 100
      const at = place(stone.at)
      const before = at + size > 101
      const from = before ? at - size : at
      const free = ends.findIndex((end) => end <= from)
      const line = free === -1 ? ends.length : free
      ends[line] = from + size
      return { ...stone, left: at, before, line }
    })
  if (placed.length === 0) {
    return null
  }
  return (
    <div className="relative" style={{ height: `${ends.length * 1.6 + 0.4}rem` }}>
      {placed.map((stone) => (
        <span
          key={`${stone.label}:${stone.line}:${stone.before}`}
          className={cn(
            'absolute flex items-center gap-2 bg-chat-canvas text-2xs font-medium whitespace-nowrap text-chat-foreground-strong',
            stone.before ? '-translate-x-full flex-row-reverse pl-1' : 'pr-1',
            SLIDE
          )}
          style={{ left: `${stone.left}%`, top: `${stone.line * 1.6 + 0.3}rem` }}
        >
          <span
            aria-hidden
            className={cn(
              'size-2.5 shrink-0 rotate-45 rounded-[3px] bg-chat-foreground-strong',
              stone.before ? '-mr-1.5' : '-ml-1.5'
            )}
          />
          {stone.label}
        </span>
      ))}
    </div>
  )
}

export function KpUiTimeline({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, decision, arriving } = useKpUiBlockScope()
  const [picked, pick] = useKpUiPick(node)
  const { span, ticks, today, tracks, milestones } = readKpUiTimeline(node, scope)
  if (tracks.length === 0 && milestones.length === 0) {
    const label = readKpUiText(node, 'label', scope, words)
    if (arriving) {
      return (
        <div
          data-kp-ui="Timeline"
          data-kp-ui-arriving=""
          className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5"
        >
          {label ? <div className="font-medium text-chat-foreground">{label}</div> : null}
          <div className="min-h-36" aria-hidden="true" />
        </div>
      )
    }
    return (
      <div
        data-kp-ui="Timeline"
        className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5"
      >
        {label ? <div className="font-medium text-chat-foreground">{label}</div> : null}
        <EmptyState
          size="row"
          kind="first-use"
          title={t('emptyState.kpUi.noDiagramData', 'No data for this diagram')}
          animate={false}
          className="-mx-3 min-h-8"
        />
      </div>
    )
  }
  const place: Place = (at) => ((at - span[0]) / (span[1] - span[0])) * 100
  return (
    <div
      data-kp-ui="Timeline"
      role="group"
      aria-label={readKpUiText(node, 'label', scope, words) ?? undefined}
      className="relative min-w-0"
    >
      <div className="absolute inset-y-0 right-0 left-28 @lg:left-36">
        <TimelineAxis ticks={ticks} today={today} place={place} />
      </div>
      <div className="relative pt-7">
        {tracks.map((track) => {
          const open = picked === track.id
          return (
            <div key={track.id} className="mb-0.5">
              <button
                type="button"
                data-kp-ui-track={track.id}
                aria-expanded={track.items.length > 0 ? open : undefined}
                aria-pressed={track.items.length > 0 ? undefined : open}
                disabled={decision !== null}
                onClick={() => pick(track.id)}
                className="grid min-h-10 w-full cursor-pointer grid-cols-[7rem_minmax(0,1fr)] items-center rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @lg:grid-cols-[9rem_minmax(0,1fr)]"
              >
                <span className="flex min-w-0 flex-col pr-3">
                  <span
                    className={cn(
                      'truncate font-semibold transition-colors',
                      open ? 'text-theme-accent-ink' : 'text-chat-foreground-strong'
                    )}
                  >
                    {track.label}
                  </span>
                  {track.owner ? (
                    <span className="truncate text-2xs text-chat-foreground-faint">
                      {track.owner}
                    </span>
                  ) : null}
                </span>
                <TrackBar track={track} open={open} place={place} />
              </button>
              {track.items.length > 0 ? (
                <Collapse open={open} keepMounted>
                  <TrackItems items={track.items} />
                </Collapse>
              ) : null}
            </div>
          )
        })}
        <div className="ml-28 @lg:ml-36">
          <Milestones milestones={milestones} place={place} />
        </div>
      </div>
    </div>
  )
}
