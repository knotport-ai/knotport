import { Button } from '@/components/ui/button'
import { useEffect, useState } from 'react'
import { LoaderCircle, Pause, Play, Square } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  changeListening,
  listeningElapsed,
  useListeningLevel,
  type ActiveListening
} from './listening-store'
import './listening.css'

function ListeningTime({ session }: { session: ActiveListening }): React.JSX.Element {
  const { startedAt, elapsedMs } = session
  const [elapsed, setElapsed] = useState(() => listeningElapsed(session))
  useEffect(() => {
    if (startedAt === undefined) {
      return
    }
    const tick = (): void => setElapsed(listeningElapsed({ startedAt, elapsedMs }))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [startedAt, elapsedMs])
  const seconds = Math.floor((startedAt === undefined ? elapsedMs : elapsed) / 1000)
  return (
    <span className="tabular-nums">
      {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
    </span>
  )
}

function Waveform({ run, detailed }: { run: string; detailed: boolean }): React.JSX.Element {
  const level = useListeningLevel((meter) => (meter.run === run ? meter.level : 0))
  const style: React.CSSProperties & { '--amplitude': number } = {
    '--amplitude': detailed ? 0.4 + 0.6 * Math.sqrt(level) : 0.74 + 0.26 * level
  }
  const bars = detailed ? [12, 18, 25, 20, 27, 23, 18, 26, 21, 14] : [9, 14, 12, 7]
  const height = detailed ? 28 : 14
  return (
    <svg
      width={detailed ? 49 : 14}
      height={height}
      fill="currentColor"
      aria-hidden="true"
      style={style}
    >
      {bars.map((bar, i) => (
        <rect
          key={i}
          x={detailed ? 5 * i : 3.5 * i + 0.5}
          y={(height - bar) / 2}
          width={detailed ? 3 : 2.5}
          height={bar}
          rx="1.5"
          style={{ animationDelay: `${-((i * 0.29) % 0.72)}s` }}
        />
      ))}
    </svg>
  )
}

function Activity({ run }: { run: string }): React.JSX.Element {
  const hearing = useListeningLevel((meter) => meter.run === run && meter.hearing)
  return (
    <span className="text-muted-foreground">
      {hearing ? 'Hearing audio…' : 'Waiting for speech'}
    </span>
  )
}

export function ListeningStatus({
  session,
  detailed = false
}: {
  session: ActiveListening
  detailed?: boolean
}): React.JSX.Element {
  const { id, phase } = session
  const paused = phase === 'paused'
  const pause = paused ? 'Resume listening' : 'Pause listening'
  const stop = 'Stop listening'
  const label = paused ? 'Paused' : phase === 'starting' ? 'Starting' : 'Listening'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          data-hearing={phase}
          className={
            detailed && phase !== 'starting'
              ? 'flex max-w-full flex-wrap items-center gap-x-2 rounded-full bg-current/5 px-2.5 py-0.5 text-xs'
              : 'flex size-3.5 shrink-0 items-center justify-center'
          }
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {paused ? (
            <Pause className="size-3.5" />
          ) : phase === 'starting' ? (
            <LoaderCircle className="size-3.5 motion-safe:animate-spin" />
          ) : (
            <Waveform run={session.run} detailed={detailed} />
          )}
          {detailed && phase !== 'starting' && (
            <>
              <span className="font-medium">{label}</span>
              <ListeningTime session={session} />
              {!paused && <Activity run={session.run} />}
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {phase !== 'starting' && (
          <DropdownMenuItem onSelect={() => changeListening(id, paused ? 'resume' : 'pause')}>
            {paused ? <Play /> : <Pause />}
            {pause}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => changeListening(id, 'stop')}>
          <Square />
          {stop}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ListeningActions({ session }: { session: ActiveListening }): React.JSX.Element {
  const paused = session.phase === 'paused'
  return (
    <>
      {session.phase !== 'starting' && (
        <Button
          size="xs"
          variant="ghost"
          type="button"
          aria-label={paused ? 'Resume listening' : 'Pause listening'}
          onClick={() => changeListening(session.id, paused ? 'resume' : 'pause')}
        >
          {paused ? <Play /> : <Pause />}
        </Button>
      )}
      <Button
        size="xs"
        variant="ghost"
        type="button"
        aria-label="Stop listening"
        onClick={() => changeListening(session.id, 'stop')}
      >
        <Square />
      </Button>
    </>
  )
}
