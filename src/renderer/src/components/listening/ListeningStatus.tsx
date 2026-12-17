import { evaluationLabel } from './listening-stage'
import { useNow } from '@/lib/window-activity/use-now'
import { LoaderCircle, Pause, Play, Square } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  changeListening,
  listeningElapsed,
  useListeningLevel,
  type ActiveListening
} from './listening-store'
import './listening.css'

function ListeningTime({
  startedAt,
  elapsedMs
}: Pick<ActiveListening, 'startedAt' | 'elapsedMs'>): React.JSX.Element {
  const now = useNow(1000, startedAt !== undefined)
  const seconds = Math.floor(listeningElapsed({ startedAt, elapsedMs }, now) / 1000)
  return (
    <span data-listening-clock="" className="tabular-nums text-xs text-muted-foreground">
      {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
    </span>
  )
}

function Waveform({
  run,
  detailed = false
}: {
  run?: string
  detailed?: boolean
}): React.JSX.Element {
  const level = useListeningLevel((meter) => (meter.run === run ? meter.level : 0))
  const style: React.CSSProperties & { '--amplitude': number } = {
    '--amplitude': detailed ? 0.4 + 0.6 * Math.sqrt(level) : 0.74 + 0.26 * level
  }
  const bars = detailed ? [7, 13, 19, 10, 16, 21, 13, 8] : [9, 14, 12, 7]
  const height = detailed ? 22 : 14
  return (
    <svg
      width={detailed ? 31 : 14}
      height={height}
      fill="currentColor"
      aria-hidden="true"
      style={style}
    >
      {bars.map((bar, i) => (
        <rect
          key={i}
          x={detailed ? 4 * i : 3.5 * i + 0.5}
          y={(height - (run ? bar : 3)) / 2}
          width={2.5}
          height={run ? bar : 3}
          rx="1.5"
          style={{ animationDelay: `${-((i * 0.29) % 0.72)}s` }}
        />
      ))}
    </svg>
  )
}

function useStatusLabel(phase?: ActiveListening['phase']): string {
  const t = useTranslate()
  if (!phase) {
    return t('listeningCopilot.stopped', 'Stopped')
  }
  return phase === 'paused'
    ? t('listeningCopilot.paused', 'Paused')
    : phase === 'starting'
      ? t('listeningCopilot.prepareSpeech', 'Preparing speech')
      : t('listeningCopilot.listening', 'Listening')
}

export function ListeningMeter({
  session,
  stoppedElapsedMs = 0
}: {
  session: ActiveListening | null
  stoppedElapsedMs?: number
}): React.JSX.Element {
  const phase = session?.phase
  const label = useStatusLabel(phase)
  return (
    <>
      <span data-hearing={phase ?? 'stopped'} data-listening-meter="">
        <Waveform
          detailed
          run={phase === 'live' || phase === 'waiting' ? session?.run : undefined}
        />
        <span data-listening-label="" className="truncate font-medium">
          {label}
        </span>
      </span>
      <ListeningTime
        startedAt={session?.startedAt}
        elapsedMs={session?.elapsedMs ?? stoppedElapsedMs}
      />
    </>
  )
}

export function ListeningActivity({ run }: { run: string }): React.JSX.Element {
  const t = useTranslate()
  const hearing = useListeningLevel((meter) => meter.run === run && meter.hearing)
  return (
    <>
      {hearing
        ? t('listeningCopilot.hearing', 'Hearing audio…')
        : t('listeningCopilot.waitingSpeech', 'Waiting for speech')}
    </>
  )
}

export function ListeningStatus({ session }: { session: ActiveListening }): React.JSX.Element {
  const t = useTranslate()
  const { id, phase } = session
  const paused = phase === 'paused'
  const label = useStatusLabel(phase)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={evaluationLabel(session.stage) ?? label}
          data-hearing={phase}
          className="flex size-3.5 shrink-0 items-center justify-center"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {paused ? (
            <Pause className="size-3.5" />
          ) : phase === 'starting' ? (
            <LoaderCircle className="size-3.5 motion-safe:animate-spin" />
          ) : (
            <Waveform run={session.run} />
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
            {paused
              ? t('listeningCopilot.resume', 'Resume listening')
              : t('listeningCopilot.pause', 'Pause listening')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => changeListening(id, 'stop')}>
          <Square />
          {t('listeningCopilot.stop', 'Stop listening')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
