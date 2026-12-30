// Every primitive that holds its place while its content changes, each beside a button that changes it.
// tests/component-fixtures/layout-stability.spec.ts presses them and requires that nothing moves.
import { useState, type ReactNode } from 'react'
import { Bell, RefreshCw } from 'lucide-react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { cn } from '@/lib/class-names'
import { AspectMedia } from './aspect-media'
import { Button } from './button'
import { FieldHintRow } from './field-hint-row'
import { NoticeSlot } from './notice-slot'
import { NumericText } from './numeric-text'
import { SizedImage } from './sized-image'
import { Skeleton } from './skeleton'
import { SwapLabel, SwapSlot } from './swap-label'
import { WeightStableLabel } from './weight-stable-label'

/** A row whose content changes with each press of the button at its start, and a line below it. */
function Scene({
  name,
  children
}: {
  name: string
  children: (step: number) => ReactNode
}): React.JSX.Element {
  const [step, setStep] = useState(0)
  return (
    <section data-scene={name} className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-step={step}
          className="w-24 shrink-0 text-left text-xs text-muted-foreground"
          onClick={() => setStep((current) => current + 1)}
        >
          {name}
        </button>
        <div data-content="" className="flex min-w-0 flex-1 items-center justify-end gap-2">
          {children(step)}
        </div>
      </div>
      <p data-below="" className="text-xs text-muted-foreground">
        The line below
      </p>
    </section>
  )
}

const isOdd = (step: number): boolean => step % 2 === 1

function Primitives(): React.JSX.Element {
  return (
    <div className="flex flex-col gap-5">
      <Scene name="busy">
        {(step) => (
          <>
            <Button size="sm" variant="ghost">
              Cancel
            </Button>
            <Button size="sm" busy={isOdd(step)} busyLabel="Saving the changes…">
              Save
            </Button>
            <Button size="sm" variant="outline" busy={isOdd(step)} busyLabel="Refreshing…">
              <RefreshCw />
              Refresh
            </Button>
            <Button size="xs" variant="secondary" busy={isOdd(step)}>
              OK
            </Button>
            <Button
              size="xs"
              variant="ghost"
              busy={isOdd(step)}
              busyShows="spinner"
              busyLabel="Connecting to the server…"
            >
              Connect
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Reload" busy={isOdd(step)}>
              <RefreshCw />
            </Button>
          </>
        )}
      </Scene>
      <Scene name="swap">
        {(step) => (
          <>
            <Button size="xs" variant="ghost">
              <SwapLabel
                align="center"
                active={isOdd(step) ? 'copied' : 'idle'}
                options={{ idle: 'Copy', copied: 'Copied to clipboard', failed: 'Could not copy' }}
              />
            </Button>
            <SwapSlot present={isOdd(step)}>
              <Button size="xs" variant="ghost">
                Remove photo
              </Button>
            </SwapSlot>
            <span className="text-xs">After</span>
          </>
        )}
      </Scene>
      <Scene name="weight">
        {(step) => (
          <>
            {['Mobile minimum width', 'Notifications', 'Illustrations'].map((label, index) => (
              <span
                key={label}
                className={cn('text-sm', step % 3 === index && 'font-semibold text-foreground')}
              >
                <WeightStableLabel>{label}</WeightStableLabel>
              </span>
            ))}
          </>
        )}
      </Scene>
      <Scene name="weight-wrap">
        {(step) => (
          // At this width the semibold text needs one more line than the regular one.
          <span className={cn('w-[9.4rem] text-sm', isOdd(step) && 'font-semibold')}>
            <WeightStableLabel block>Workspace minimum width and cleanup rules</WeightStableLabel>
          </span>
        )}
      </Scene>
      <Scene name="weight-lines">
        {(step) => (
          <span className={cn('w-[9.4rem] text-sm', isOdd(step) && 'font-semibold')}>
            <WeightStableLabel block lines={2}>
              Workspace minimum width, cleanup rules and everything after them
            </WeightStableLabel>
          </span>
        )}
      </Scene>
      <Scene name="numeric">
        {(step) => (
          <>
            <span className="text-xs">
              <NumericText value={isOdd(step) ? '100%' : '7%'} reserve="100%" />
            </span>
            <span className="text-xs">downloaded</span>
          </>
        )}
      </Scene>
      <Scene name="hint">
        {(step) => (
          <div className="w-64">
            <span className="text-sm">Display name</span>
            <FieldHintRow
              error={
                [
                  undefined,
                  'Enter a name.',
                  'Enter a name between two and eighty letters long, without a line break.'
                ][step % 3]
              }
            />
            <FieldHintRow
              description="Shown on your profile card."
              warning={isOdd(step) ? 'Others already use this name.' : undefined}
            />
          </div>
        )}
      </Scene>
      <Scene name="notice">
        {(step) => (
          <NoticeSlot open={isOdd(step)} reserve>
            <p className="flex items-center gap-2 text-xs">
              <Bell className="size-3.5" />
              This bot is paused.
            </p>
          </NoticeSlot>
        )}
      </Scene>
      <Scene name="skeleton">
        {(step) => (
          <span className="flex h-5 w-40 items-center text-sm">
            {isOdd(step) ? 'Loaded' : <Skeleton className="h-3 w-32" />}
          </span>
        )}
      </Scene>
    </div>
  )
}

export const primitives = defineFixture({ width: 720, render: () => <Primitives /> })

/** Pictures the test answers late: one shape known, one ratio known, and two whose size nothing knows. */
export const media = defineFixture({
  width: 480,
  render: () => (
    <div className="flex flex-col gap-3">
      <AspectMedia
        data-media="sized"
        src="/stability-sized.svg"
        alt="Sized"
        width={320}
        height={80}
      />
      <AspectMedia
        data-media="ratio"
        src="/stability-ratio.svg"
        alt="Ratio"
        ratio={6}
        fit="cover"
      />
      <p data-below="" className="text-xs text-muted-foreground">
        The line below
      </p>
      <UnknownMedia />
    </div>
  )
})

function UnknownMedia(): React.JSX.Element {
  const [visits, setVisits] = useState(1)
  return (
    <div>
      <button
        type="button"
        data-revisit={visits}
        className="text-xs"
        onClick={() => setVisits((current) => current + 1)}
      >
        Visit again
      </button>
      <AspectMedia
        key={visits}
        data-media="unknown"
        src="/stability-unknown.svg"
        alt="Unknown"
        pendingHeight={40}
      />
      <SizedImage
        key={`flowing-${visits}`}
        data-media="flowing"
        src={`/stability-flowing.svg?visit=${visits}`}
        sizeKey="flowing.svg"
        alt="Flowing"
        pendingHeight={40}
      />
      <p data-below-unknown="" className="text-xs text-muted-foreground">
        The line under it
      </p>
    </div>
  )
}

/** The opposite of the primitives: what the recorder has to catch. */
function Unstable(): React.JSX.Element {
  const [step, setStep] = useState(0)
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        data-unstable-step={step}
        className="w-fit text-xs"
        onClick={() => setStep((current) => current + 1)}
      >
        Change
      </button>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" data-unstable-neighbour="">
          Cancel
        </Button>
        <Button size="sm" data-unstable-button="">
          {isOdd(step) ? 'Saving the changes…' : 'Save'}
        </Button>
      </div>
      {isOdd(step) ? <p className="text-xs">An error pushes the next line down.</p> : null}
      <p data-unstable-below="" className="text-xs">
        The line below
      </p>
    </div>
  )
}

export const unstable = defineFixture({ width: 480, render: () => <Unstable /> })

/** A list that starts to overflow, in the plain and in the reserved scroller. */
function ScrollLanes(): React.JSX.Element {
  const [rows, setRows] = useState(2)
  return (
    <div className="flex gap-6">
      <button
        type="button"
        data-scroll-rows={rows}
        className="h-fit text-xs"
        onClick={() => setRows((current) => (current > 2 ? 2 : 20))}
      >
        Change
      </button>
      {['plain', 'scroll-stable', 'scroll-stable-both'].map((lane) => (
        <div
          key={lane}
          data-scroller={lane}
          className={cn(
            'h-32 w-44 overflow-y-auto scrollbar-sleek bg-foreground/4',
            lane !== 'plain' && lane
          )}
        >
          <div data-scroll-column={lane} className="text-xs">
            {Array.from({ length: rows }, (_, index) => (
              <p key={index}>Row {index + 1}</p>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export const scrollLanes = defineFixture({ width: 720, render: () => <ScrollLanes /> })
